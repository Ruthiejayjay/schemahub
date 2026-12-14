import type { ConnectionOptions } from 'bullmq';

export const WEBHOOK_DELIVERY_QUEUE = 'webhook-deliveries';
export const WEBHOOK_DELIVERY_JOB_NAME = 'deliver-webhook';

export const WEBHOOK_MAX_ATTEMPTS = 5;
export const WEBHOOK_DEFAULT_BACKOFF_DELAY_MS = 2000;
export const WEBHOOK_BACKOFF_JITTER = 0.25;
export const WEBHOOK_HTTP_TIMEOUT_MS = 5000;
export const WEBHOOK_MAX_RESPONSE_PREVIEW_BYTES = 4096;
export const WEBHOOK_CIRCUIT_BREAKER_THRESHOLD = 10;

export interface WebhookDeliveryJobData {
  deliveryId: string;
}

/**
 * Parse REDIS_URL into BullMQ ConnectionOptions with maxRetriesPerRequest: null
 * (required by BullMQ workers and avoids ioredis type conflicts).
 */
export function buildBullMqConnection(redisUrl: string): ConnectionOptions {
  const parsed = new URL(redisUrl);
  const dbPath = parsed.pathname.replace(/^\//, '');
  const db = dbPath ? Number(dbPath) : undefined;

  return {
    host: parsed.hostname || 'localhost',
    port: parsed.port ? Number(parsed.port) : 6379,
    username: parsed.username ? decodeURIComponent(parsed.username) : undefined,
    password: parsed.password ? decodeURIComponent(parsed.password) : undefined,
    db: Number.isFinite(db) ? db : undefined,
    tls: parsed.protocol === 'rediss:' ? {} : undefined,
    maxRetriesPerRequest: null,
  };
}