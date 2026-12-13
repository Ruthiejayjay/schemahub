import { createHmac, randomBytes } from 'node:crypto';
import { safeEqualHex } from '../crypto/crypto.util';

export const WEBHOOK_SECRET_PREFIX = 'whsec_';

export const WEBHOOK_HEADER_DELIVERY = 'X-SchemaHub-Delivery';
export const WEBHOOK_HEADER_EVENT = 'X-SchemaHub-Event';
export const WEBHOOK_HEADER_TIMESTAMP = 'X-SchemaHub-Timestamp';
export const WEBHOOK_HEADER_SIGNATURE = 'X-SchemaHub-Signature-256';

export function generateWebhookSecret(): string {
  return `${WEBHOOK_SECRET_PREFIX}${randomBytes(24).toString('hex')}`;
}

export interface SignedWebhookResult {
  timestamp: number;
  signature: string;
  headerValue: string;
}

/**
 * Computes HMAC-SHA256 over `${timestamp}.${rawBody}` and formats `t=<ts>,v1=<hex>`.
 */
export function signWebhookPayload(
  rawBody: string,
  secret: string,
  timestampSeconds = Math.floor(Date.now() / 1000),
): SignedWebhookResult {
  const signedContent = `${timestampSeconds}.${rawBody}`;
  const signature = createHmac('sha256', secret)
    .update(signedContent, 'utf8')
    .digest('hex');

  return {
    timestamp: timestampSeconds,
    signature,
    headerValue: `t=${timestampSeconds},v1=${signature}`,
  };
}

export interface BuildWebhookHeadersParams {
  deliveryId: string;
  eventType: string;
  rawBody: string;
  secret: string;
  timestampSeconds?: number;
}

export function buildWebhookHeaders(
  params: BuildWebhookHeadersParams,
): Record<string, string> {
  const signed = signWebhookPayload(
    params.rawBody,
    params.secret,
    params.timestampSeconds,
  );

  return {
    'Content-Type': 'application/json',
    'User-Agent': 'SchemaHub-Webhooks/1.0',
    [WEBHOOK_HEADER_DELIVERY]: params.deliveryId,
    [WEBHOOK_HEADER_EVENT]: params.eventType,
    [WEBHOOK_HEADER_TIMESTAMP]: String(signed.timestamp),
    [WEBHOOK_HEADER_SIGNATURE]: signed.headerValue,
  };
}

export function verifyWebhookSignature(
  rawBody: string,
  signatureHeader: string,
  secret: string,
  toleranceSeconds = 300,
  nowSeconds = Math.floor(Date.now() / 1000),
): boolean {
  const parts = new Map<string, string>();
  for (const segment of signatureHeader.split(',')) {
    const [k, v] = segment.split('=');
    if (k && v) {
      parts.set(k.trim(), v.trim());
    }
  }

  const rawTs = parts.get('t');
  const providedSig = parts.get('v1');
  if (!rawTs || !providedSig || !/^\d+$/.test(rawTs)) {
    return false;
  }

  const timestamp = Number(rawTs);
  if (Math.abs(nowSeconds - timestamp) > toleranceSeconds) {
    return false;
  }

  const expected = signWebhookPayload(rawBody, secret, timestamp);
  return safeEqualHex(expected.signature, providedSig);
}