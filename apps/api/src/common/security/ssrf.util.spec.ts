import { describe, expect, it } from 'vitest';
import {
  isBlockedIpv4,
  isBlockedIpv6,
  validateWebhookTargetUrl,
} from './ssrf.util';

describe('ssrf.util', () => {
  describe('isBlockedIpv4', () => {
    it.each([
      '0.0.0.0',
      '10.0.0.1',
      '100.64.0.1',
      '127.0.0.1',
      '127.255.255.254',
      '169.254.169.254',
      '172.16.0.1',
      '172.31.255.255',
      '192.168.1.10',
      '224.0.0.1',
      '255.255.255.255',
    ])('blocks private/reserved IPv4 %s', (ip) => {
      expect(isBlockedIpv4(ip)).toBe(true);
    });

    it.each(['1.1.1.1', '8.8.8.8', '93.184.216.34', '172.32.0.1', '192.169.0.1'])(
      'allows public IPv4 %s',
      (ip) => {
        expect(isBlockedIpv4(ip)).toBe(false);
      },
    );
  });

  describe('isBlockedIpv6', () => {
    it.each([
      '::',
      '::1',
      '::ffff:127.0.0.1',
      '::ffff:169.254.169.254',
      '::ffff:10.0.0.5',
      'fc00::1',
      'fd12:3456::1',
      'fe80::1',
      'fe80::1%en0',
      'ff02::1',
      '64:ff9b::127.0.0.1',
    ])('blocks private/reserved IPv6 %s', (ip) => {
      expect(isBlockedIpv6(ip)).toBe(true);
    });

    it.each(['2606:4700:4700::1111', '2001:4860:4860::8888', '::ffff:8.8.8.8'])(
      'allows public IPv6 %s',
      (ip) => {
        expect(isBlockedIpv6(ip)).toBe(false);
      },
    );
  });

  describe('validateWebhookTargetUrl', () => {
    it('rejects non-HTTPS URLs by default', async () => {
      const res = await validateWebhookTargetUrl('http://example.com/hook');
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.errorCode).toBe('DISALLOWED_PROTOCOL');
    });

    it('rejects embedded credentials', async () => {
      const res = await validateWebhookTargetUrl('https://user:pass@example.com/hook');
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.errorCode).toBe('INVALID_URL');
    });

    it('blocks literal loopback IPv4 and IPv6', async () => {
      const v4 = await validateWebhookTargetUrl('https://127.0.0.1/hook');
      const v6 = await validateWebhookTargetUrl('https://[::1]/hook');
      expect(v4.ok).toBe(false);
      expect(v6.ok).toBe(false);
      if (!v4.ok) expect(v4.errorCode).toBe('SSRF_BLOCKED');
      if (!v6.ok) expect(v6.errorCode).toBe('SSRF_BLOCKED');
    });

    it('blocks hostnames when any resolved DNS record is private', async () => {
      const res = await validateWebhookTargetUrl('https://rebind.example.com/hook', {
        lookupFn: async () => [
          { address: '93.184.216.34', family: 4 },
          { address: '169.254.169.254', family: 4 },
        ],
      });
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.errorCode).toBe('SSRF_BLOCKED');
        expect(res.blockedIp).toBe('169.254.169.254');
      }
    });

    it('allows hostnames resolving strictly to public IPs', async () => {
      const res = await validateWebhookTargetUrl('https://hooks.example.com/events', {
        lookupFn: async () => [
          { address: '93.184.216.34', family: 4 },
          { address: '2606:2800:220:1:248:1893:25c8:1946', family: 6 },
        ],
      });
      expect(res.ok).toBe(true);
    });

    it('allowlists internal simulator sink when ENABLE_SIMULATOR is active', async () => {
      const res = await validateWebhookTargetUrl(
        'http://api:4000/api/v1/simulator/webhook-sink/flaky',
        {
          enableSimulator: true,
          simulatorInternalBaseUrl: 'http://api:4000',
        },
      );
      expect(res.ok).toBe(true);
      if (res.ok) expect(res.isSimulatorAllowlisted).toBe(true);
    });
  });
});