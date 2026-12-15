import { ConfigService } from "@nestjs/config";
import { afterEach, describe, expect, it } from "vitest";
import { PUBSUB_CHANNELS } from "./pubsub.channels";
import { PubSubService } from "./pubsub.service";

const runRedisTests = process.env.RUN_INTEGRATION_TESTS === "true";

describe("PUBSUB_CHANNELS", () => {
  it("builds deterministic project-scoped channel names", () => {
    const id = "01950000-0000-7000-8000-000000000001";
    expect(PUBSUB_CHANNELS.schemaPublished(id)).toBe(
      `schemahub:project:${id}:schemaPublished`,
    );
    expect(PUBSUB_CHANNELS.proposalUpdated(id)).toBe(
      `schemahub:project:${id}:proposalUpdated`,
    );
    expect(PUBSUB_CHANNELS.webhookDeliveryUpdated(id)).toBe(
      `schemahub:project:${id}:webhookDeliveryUpdated`,
    );
  });
});

describe.skipIf(!runRedisTests)("PubSubService (Redis)", () => {
  let pubsub: PubSubService | null = null;

  afterEach(async () => {
    if (pubsub) {
      await pubsub.onModuleDestroy();
      pubsub = null;
    }
  });

  it("fans out events to multiple subscribers and revives Date fields", async () => {
    const config = new ConfigService({
      REDIS_URL: process.env.REDIS_URL ?? "redis://localhost:6379",
    });
    pubsub = new PubSubService(config);

    const channel = PUBSUB_CHANNELS.schemaPublished(`test-${Date.now()}`);
    const sub1 = await pubsub.subscribe<{ id: string; createdAt: Date }>(
      channel,
    );
    const sub2 = await pubsub.subscribe<{ id: string; createdAt: Date }>(
      channel,
    );

    const now = new Date("2026-12-15T10:00:00.000Z");
    await pubsub.publish(channel, { id: "ver-1", createdAt: now });

    const [r1, r2] = await Promise.all([sub1.next(), sub2.next()]);
    expect(r1.done).toBe(false);
    expect(r2.done).toBe(false);
    expect(r1.value.id).toBe("ver-1");
    expect(r1.value.createdAt).toBeInstanceOf(Date);
    expect(r1.value.createdAt.toISOString()).toBe(now.toISOString());
    expect(r2.value.id).toBe("ver-1");

    await sub1.return?.();
    await sub2.return?.();
  });
});
