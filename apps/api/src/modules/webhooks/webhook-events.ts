export const ALL_WEBHOOK_EVENT_TYPES = [
  'schema.published',
  'schema.breaking_detected',
  'proposal.opened',
  'proposal.updated',
  'proposal.merged',
  'proposal.rejected',
] as const;

export type WebhookEventType = (typeof ALL_WEBHOOK_EVENT_TYPES)[number];

const VALID_EVENT_SET = new Set<string>(ALL_WEBHOOK_EVENT_TYPES);

export function normalizeWebhookEvents(raw: unknown): WebhookEventType[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (item): item is WebhookEventType =>
      typeof item === 'string' && VALID_EVENT_SET.has(item),
  );
}