import { describe, expect, it } from 'vitest';
import {
  buildWebhookHeaders,
  generateWebhookSecret,
  signWebhookPayload,
  verifyWebhookSignature,
  WEBHOOK_HEADER_DELIVERY,
  WEBHOOK_HEADER_EVENT,
  WEBHOOK_HEADER_SIGNATURE,
  WEBHOOK_HEADER_TIMESTAMP,
} from './webhook-signature.util';

describe('webhook-signature.util', () => {
  it('generates whsec_ prefixed random secrets', () => {
    const s1 = generateWebhookSecret();
    const s2 = generateWebhookSecret();
    expect(s1).toMatch(/^whsec_[0-9a-f]{48}$/);
    expect(s1).not.toBe(s2);
  });

  it('signs and verifies payloads with matching secret and timestamp window', () => {
    const secret = generateWebhookSecret();
    const rawBody = JSON.stringify({ event: 'schema.published', version: 2 });
    const ts = 1_765_000_000;

    const signed = signWebhookPayload(rawBody, secret, ts);
    expect(signed.headerValue).toBe(`t=${ts},v1=${signed.signature}`);
    expect(verifyWebhookSignature(rawBody, signed.headerValue, secret, 300, ts + 60)).toBe(true);
    expect(verifyWebhookSignature(rawBody + ' ', signed.headerValue, secret, 300, ts + 60)).toBe(false);
    expect(verifyWebhookSignature(rawBody, signed.headerValue, 'wrong_secret', 300, ts + 60)).toBe(false);
    expect(verifyWebhookSignature(rawBody, signed.headerValue, secret, 300, ts + 301)).toBe(false);
  });

  it('builds all required SchemaHub webhook headers', () => {
    const secret = generateWebhookSecret();
    const headers = buildWebhookHeaders({
      deliveryId: '01950000-0000-7000-8000-000000000001',
      eventType: 'schema.published',
      rawBody: '{"ok":true}',
      secret,
      timestampSeconds: 1_765_000_000,
    });

    expect(headers[WEBHOOK_HEADER_DELIVERY]).toBe('01950000-0000-7000-8000-000000000001');
    expect(headers[WEBHOOK_HEADER_EVENT]).toBe('schema.published');
    expect(headers[WEBHOOK_HEADER_TIMESTAMP]).toBe('1765000000');
    expect(headers[WEBHOOK_HEADER_SIGNATURE]).toMatch(/^t=1765000000,v1=[0-9a-f]{64}$/);
  });
});