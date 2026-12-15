import { lookup as dnsLookup } from "node:dns/promises";
import type { LookupAddress } from "node:dns";
import { isIP } from "node:net";

export interface SsrfValidationOptions {
  /** Allow plain http:// targets (e.g. local dev or integration tests). Defaults to false. */
  allowHttp?: boolean;
  /** Allow loopback / private IPs (never enable in production). Defaults to false. */
  allowPrivateIps?: boolean;
  /** Enable the documented internal simulator sink exception. */
  enableSimulator?: boolean;
  /** Base URL for the internal simulator (e.g. http://api:4000 or http://localhost:4000). */
  simulatorInternalBaseUrl?: string;
  /** Injectable DNS lookup function for deterministic unit testing. */
  lookupFn?: (
    hostname: string,
    options: { all: true; verbatim: true },
  ) => Promise<LookupAddress[]>;
}

export type SsrfValidationResult =
  | {
      ok: true;
      url: URL;
      addresses: LookupAddress[];
      isSimulatorAllowlisted: boolean;
    }
  | {
      ok: false;
      errorCode:
        | "INVALID_URL"
        | "DISALLOWED_PROTOCOL"
        | "DNS_RESOLUTION_FAILED"
        | "SSRF_BLOCKED";
      reason: string;
      blockedIp?: string;
    };

const SIMULATOR_SINK_PREFIX = "/api/v1/simulator/webhook-sink/";

/**
 * Convert a dotted-quad IPv4 string to an unsigned 32-bit integer.
 */
function ipv4ToUint32(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const octet = Number(part);
    if (octet < 0 || octet > 255) return null;
    value = ((value << 8) | octet) >>> 0;
  }
  return value;
}

function inIpv4Cidr(ipUint: number, base: string, prefixLen: number): boolean {
  const baseUint = ipv4ToUint32(base);
  if (baseUint === null) return false;
  const mask = prefixLen === 0 ? 0 : (~0 << (32 - prefixLen)) >>> 0;
  return (ipUint & mask) === (baseUint & mask);
}

export function isBlockedIpv4(ip: string): boolean {
  const ipUint = ipv4ToUint32(ip);
  if (ipUint === null) return true;

  return (
    inIpv4Cidr(ipUint, "0.0.0.0", 8) || // Current network / unspecified
    inIpv4Cidr(ipUint, "10.0.0.0", 8) || // RFC1918
    inIpv4Cidr(ipUint, "100.64.0.0", 10) || // CGNAT (RFC6598)
    inIpv4Cidr(ipUint, "127.0.0.0", 8) || // Loopback
    inIpv4Cidr(ipUint, "169.254.0.0", 16) || // Link-local & cloud metadata
    inIpv4Cidr(ipUint, "172.16.0.0", 12) || // RFC1918
    inIpv4Cidr(ipUint, "192.0.0.0", 24) || // IETF protocol assignments
    inIpv4Cidr(ipUint, "192.0.2.0", 24) || // TEST-NET-1
    inIpv4Cidr(ipUint, "192.168.0.0", 16) || // RFC1918
    inIpv4Cidr(ipUint, "198.18.0.0", 15) || // Benchmarking
    inIpv4Cidr(ipUint, "198.51.100.0", 24) || // TEST-NET-2
    inIpv4Cidr(ipUint, "203.0.113.0", 24) || // TEST-NET-3
    inIpv4Cidr(ipUint, "224.0.0.0", 4) || // Multicast
    inIpv4Cidr(ipUint, "240.0.0.0", 4) // Reserved + broadcast (255.255.255.255)
  );
}

/**
 * Expand any valid IPv6 address (including :: and IPv4-embedded forms) into 8 16-bit groups.
 */
function parseIpv6Groups(rawIp: string): number[] | null {
  // Strip zone index (e.g. fe80::1%en0)
  const ip = rawIp.split("%")[0].toLowerCase();

  const doubleColonParts = ip.split("::");
  if (doubleColonParts.length > 2) return null;

  const parseSegmentList = (segment: string): number[] | null => {
    if (!segment) return [];
    const tokens = segment.split(":");
    const groups: number[] = [];

    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i];
      if (token.includes(".")) {
        // Embedded IPv4 is only valid as the final token
        if (i !== tokens.length - 1) return null;
        const v4 = ipv4ToUint32(token);
        if (v4 === null) return null;
        groups.push((v4 >>> 16) & 0xffff, v4 & 0xffff);
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(token)) return null;
        groups.push(parseInt(token, 16));
      }
    }
    return groups;
  };

  if (doubleColonParts.length === 1) {
    const groups = parseSegmentList(doubleColonParts[0]);
    return groups && groups.length === 8 ? groups : null;
  }

  const head = parseSegmentList(doubleColonParts[0]);
  const tail = parseSegmentList(doubleColonParts[1]);
  if (!head || !tail) return null;
  const missing = 8 - (head.length + tail.length);
  if (missing < 1) return null;

  return [...head, ...new Array<number>(missing).fill(0), ...tail];
}

export function isBlockedIpv6(ip: string): boolean {
  const groups = parseIpv6Groups(ip);
  if (!groups) return true;

  const [g0, g1, g2, g3, g4, g5, g6, g7] = groups;

  // ::/128 (unspecified) and ::1/128 (loopback)
  const firstSevenZero =
    g0 === 0 &&
    g1 === 0 &&
    g2 === 0 &&
    g3 === 0 &&
    g4 === 0 &&
    g5 === 0 &&
    g6 === 0;
  if (firstSevenZero && (g7 === 0 || g7 === 1)) return true;

  // ::ffff:0:0/96 (IPv4-mapped IPv6) -> check underlying IPv4
  if (
    g0 === 0 &&
    g1 === 0 &&
    g2 === 0 &&
    g3 === 0 &&
    g4 === 0 &&
    g5 === 0xffff
  ) {
    const embeddedIpv4 = `${(g6 >>> 8) & 0xff}.${g6 & 0xff}.${(g7 >>> 8) & 0xff}.${g7 & 0xff}`;
    return isBlockedIpv4(embeddedIpv4);
  }

  // 64:ff9b::/96 & 64:ff9b:1::/48 (NAT64 well-known / local-use)
  if (g0 === 0x0064 && g1 === 0xff9b && (g2 === 0 || g2 === 1)) return true;

  // 100::/64 (Discard-Only)
  if (g0 === 0x0100 && g1 === 0 && g2 === 0 && g3 === 0) return true;

  // 2001:db8::/32 (Documentation)
  if (g0 === 0x2001 && g1 === 0x0db8) return true;

  // fc00::/7 (Unique Local Addresses: fc00:: - fdff::)
  if ((g0 & 0xfe00) === 0xfc00) return true;

  // fe80::/10 (Link-Local: fe80:: - febf::)
  if ((g0 & 0xffc0) === 0xfe80) return true;

  // ff00::/8 (Multicast)
  if ((g0 & 0xff00) === 0xff00) return true;

  return false;
}

export function isBlockedIpAddress(ip: string): boolean {
  const version = isIP(ip.split("%")[0]);
  if (version === 4) return isBlockedIpv4(ip);
  if (version === 6) return isBlockedIpv6(ip);
  return true;
}

function isSimulatorAllowlistedUrl(
  url: URL,
  options: SsrfValidationOptions,
): boolean {
  if (!options.enableSimulator || !options.simulatorInternalBaseUrl) {
    return false;
  }
  if (!url.pathname.startsWith(SIMULATOR_SINK_PREFIX)) {
    return false;
  }
  try {
    const base = new URL(options.simulatorInternalBaseUrl);
    return url.origin === base.origin;
  } catch {
    return false;
  }
}

/**
 * Validate a webhook target URL before registration or outbound delivery.
 * Resolves all DNS records and rejects any private, loopback, link-local,
 * metadata, CGNAT, or multicast IP unless explicitly allowlisted.
 */
export async function validateWebhookTargetUrl(
  rawUrl: string,
  options: SsrfValidationOptions = {},
): Promise<SsrfValidationResult> {
  let url: URL;
  try {
    url = new URL(rawUrl.trim());
  } catch {
    return {
      ok: false,
      errorCode: "INVALID_URL",
      reason: "Webhook URL must be a valid absolute URL",
    };
  }

  if (url.username || url.password) {
    return {
      ok: false,
      errorCode: "INVALID_URL",
      reason: "Webhook URL must not contain embedded credentials",
    };
  }

  const isSimulator = isSimulatorAllowlistedUrl(url, options);
  const allowHttp = options.allowHttp === true || isSimulator;

  if (url.protocol !== "https:" && !(allowHttp && url.protocol === "http:")) {
    return {
      ok: false,
      errorCode: "DISALLOWED_PROTOCOL",
      reason: allowHttp
        ? "Webhook URL must use https:// or http://"
        : "Webhook URL must use https://",
    };
  }

  // Node URL.hostname keeps brackets around IPv6 literals (e.g. "[::1]")
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  if (!hostname) {
    return {
      ok: false,
      errorCode: "INVALID_URL",
      reason: "Webhook URL is missing a hostname",
    };
  }

  if (isSimulator) {
    return {
      ok: true,
      url,
      addresses: [],
      isSimulatorAllowlisted: true,
    };
  }

  const literalIpVersion = isIP(hostname);
  let addresses: LookupAddress[];

  if (literalIpVersion !== 0) {
    addresses = [{ address: hostname, family: literalIpVersion }];
  } else {
    const resolver = options.lookupFn ?? dnsLookup;
    try {
      const resolved = options.lookupFn
        ? await options.lookupFn(hostname, { all: true, verbatim: true })
        : await dnsLookup(hostname, { all: true, verbatim: true });
      addresses = Array.isArray(resolved) ? resolved : [resolved];
    } catch (err) {
      return {
        ok: false,
        errorCode: "DNS_RESOLUTION_FAILED",
        reason: `Failed to resolve hostname "${hostname}": ${
          err instanceof Error ? err.message : "unknown DNS error"
        }`,
      };
    }

    if (!addresses || addresses.length === 0) {
      return {
        ok: false,
        errorCode: "DNS_RESOLUTION_FAILED",
        reason: `Hostname "${hostname}" did not resolve to any IP addresses`,
      };
    }
  }

  if (!options.allowPrivateIps) {
    for (const entry of addresses) {
      if (isBlockedIpAddress(entry.address)) {
        return {
          ok: false,
          errorCode: "SSRF_BLOCKED",
          reason: `Resolved IP "${entry.address}" is in a blocked private, loopback, or metadata range`,
          blockedIp: entry.address,
        };
      }
    }
  }

  return {
    ok: true,
    url,
    addresses,
    isSimulatorAllowlisted: false,
  };
}
