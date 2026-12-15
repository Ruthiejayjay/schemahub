import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DeliveryStatus, Prisma, WebhookDelivery } from '@prisma/client';
import { Queue } from 'bullmq';
import { PrismaService } from '../../prisma/prisma.service';
import { PUBSUB_CHANNELS } from '../../redis/pubsub.channels';
import { PubSubService } from '../../redis/pubsub.service';
import { AuditService } from '../audit/audit.service';
import { normalizeWebhookEvents, WebhookEventType } from './webhook-events';
import {
  buildBullMqConnection,
  WEBHOOK_BACKOFF_JITTER,
  WEBHOOK_DEFAULT_BACKOFF_DELAY_MS,
  WEBHOOK_DELIVERY_JOB_NAME,
  WEBHOOK_DELIVERY_QUEUE,
  WEBHOOK_MAX_ATTEMPTS,
  type WebhookDeliveryJobData,
} from './webhook-queue.constants';

export interface DispatchWebhookEventParams {
  projectId: string;
  eventType: WebhookEventType;
  payload: Record<string, unknown>;
}

@Injectable()
export class WebhookQueueService implements OnModuleDestroy {
  private readonly logger = new Logger(WebhookQueueService.name);
  private readonly queue: Queue<WebhookDeliveryJobData>;
  private readonly backoffDelayMs: number;

  constructor(
    private readonly configService: ConfigService,
    private readonly prisma: PrismaService,
    private readonly pubSubService: PubSubService,
    private readonly auditService: AuditService,
  ) {
    const redisUrl =
      this.configService.get<string>('REDIS_URL') ?? 'redis://localhost:6379';
    const configuredDelay = Number(
      this.configService.get<string>('WEBHOOK_RETRY_BASE_DELAY_MS') ??
        WEBHOOK_DEFAULT_BACKOFF_DELAY_MS,
    );
    this.backoffDelayMs =
      Number.isFinite(configuredDelay) && configuredDelay >= 10
        ? configuredDelay
        : WEBHOOK_DEFAULT_BACKOFF_DELAY_MS;

    this.queue = new Queue<WebhookDeliveryJobData>(WEBHOOK_DELIVERY_QUEUE, {
      connection: buildBullMqConnection(redisUrl),
      defaultJobOptions: {
        attempts: WEBHOOK_MAX_ATTEMPTS,
        backoff: {
          type: 'exponential',
          delay: this.backoffDelayMs,
          jitter: WEBHOOK_BACKOFF_JITTER,
        },
        removeOnComplete: { count: 1000 },
        removeOnFail: { count: 2000 },
      },
    });
  }

  async enqueueDelivery(deliveryId: string): Promise<void> {
    await this.queue.add(
      WEBHOOK_DELIVERY_JOB_NAME,
      { deliveryId },
      { jobId: deliveryId },
    );
  }

  /**
   * Persist PENDING WebhookDelivery records for every active endpoint subscribed
   * to `eventType`, enqueue BullMQ jobs, and publish initial real-time updates.
   * Call strictly AFTER the originating Postgres transaction has committed.
   */
  async dispatchEvent(
    params: DispatchWebhookEventParams,
  ): Promise<WebhookDelivery[]> {
    const endpoints = await this.prisma.webhookEndpoint.findMany({
      where: {
        projectId: params.projectId,
        isActive: true,
      },
    });

    const matching = endpoints.filter((ep) =>
      normalizeWebhookEvents(ep.subscribedEvents).includes(params.eventType),
    );
    if (matching.length === 0) return [];

    const occurredAt = new Date().toISOString();
    const envelope: Prisma.InputJsonValue = {
      event: params.eventType,
      projectId: params.projectId,
      occurredAt,
      data: params.payload as Prisma.InputJsonValue,
    };

    const createdDeliveries: WebhookDelivery[] = [];

    for (const endpoint of matching) {
      const delivery = await this.prisma.webhookDelivery.create({
        data: {
          webhookEndpointId: endpoint.id,
          projectId: params.projectId,
          eventType: params.eventType,
          payload: envelope,
          status: DeliveryStatus.PENDING,
          attemptCount: 0,
        },
      });
      createdDeliveries.push(delivery);

      try {
        await this.enqueueDelivery(delivery.id);
      } catch (err) {
        this.logger.error(
          `Failed to enqueue webhook delivery ${delivery.id}: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }

      await this.emitDeliveryUpdate(delivery);
    }

    return createdDeliveries;
  }

  /**
   * Create a new PENDING delivery cloned from an existing delivery so the
   * original attempt history stays immutable for auditability, then enqueue it.
   */
  async createReplayDelivery(params: {
    originalDelivery: WebhookDelivery;
    organizationId: string;
    actorUserId: string;
  }): Promise<WebhookDelivery> {
    const { originalDelivery, organizationId, actorUserId } = params;

    const replayed = await this.prisma.$transaction(async (tx) => {
      const created = await tx.webhookDelivery.create({
        data: {
          webhookEndpointId: originalDelivery.webhookEndpointId,
          projectId: originalDelivery.projectId,
          eventType: originalDelivery.eventType,
          payload: originalDelivery.payload as Prisma.InputJsonValue,
          status: DeliveryStatus.PENDING,
          attemptCount: 0,
        },
      });

      await this.auditService.record(
        {
          organizationId,
          projectId: originalDelivery.projectId,
          actorUserId,
          action: 'webhook.delivery_replayed',
          resourceType: 'WEBHOOK',
          resourceId: created.id,
          metadata: {
            originalDeliveryId: originalDelivery.id,
            webhookEndpointId: originalDelivery.webhookEndpointId,
            eventType: originalDelivery.eventType,
          },
        },
        tx,
      );

      return created;
    });

    await this.enqueueDelivery(replayed.id);
    await this.emitDeliveryUpdate(replayed);

    return replayed;
  }

  async emitDeliveryUpdate(delivery: WebhookDelivery): Promise<void> {
    try {
      await this.pubSubService.publish(
        PUBSUB_CHANNELS.webhookDeliveryUpdated(delivery.projectId),
        delivery,
      );
    } catch (err) {
      this.logger.warn(
        `Failed to publish webhookDeliveryUpdated for ${delivery.id}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.queue.close();
  }
}