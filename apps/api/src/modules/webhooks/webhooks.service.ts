import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  DeliveryStatus,
  OrgRole,
  WebhookDelivery,
  WebhookEndpoint,
} from '@prisma/client';
import { z } from 'zod';
import { encryptAesGcm } from '../../common/crypto/crypto.util';
import { DomainError } from '../../common/errors/domain.error';
import {
  buildConnection,
  buildKeysetCursorWhere,
  normalizePageSize,
} from '../../common/pagination/cursor.util';
import { generateWebhookSecret } from '../../common/security/webhook-signature.util';
import { assertUuid, parseWithZod } from '../../common/validation/zod.util';
import type { DataLoaders } from '../../graphql/dataloaders.factory';
import { WebhookEventTypeEnum } from '../../graphql/enums';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AuthorizationService } from '../auth/authorization.service';
import { WebhookQueueService } from './webhook-queue.service';
import {
  CreateWebhookEndpointInput,
  UpdateWebhookEndpointInput,
  WebhookDeliveryConnection,
} from './webhooks.models';

const endpointNameSchema = z
  .string()
  .trim()
  .min(2, 'Webhook endpoint name must be at least 2 characters')
  .max(120, 'Webhook endpoint name must be 120 characters or fewer');

const subscribedEventsSchema = z
  .array(z.nativeEnum(WebhookEventTypeEnum))
  .min(1, 'Subscribe to at least one webhook event')
  .transform((arr) => [...new Set(arr)]);

const createEndpointSchema = z.object({
  name: endpointNameSchema,
  url: z.string().trim().min(1, 'Webhook URL is required').max(2048),
  subscribedEvents: subscribedEventsSchema,
});

const updateEndpointSchema = z.object({
  name: endpointNameSchema.optional(),
  url: z.string().trim().min(1).max(2048).optional(),
  subscribedEvents: subscribedEventsSchema.optional(),
  isActive: z.boolean().optional(),
});

@Injectable()
export class WebhooksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    private readonly auditService: AuditService,
    private readonly authorizationService: AuthorizationService,
    private readonly webhookQueueService: WebhookQueueService,
  ) {}

  private getEncryptionKey(): string {
    const key = this.configService.get<string>('WEBHOOK_ENCRYPTION_KEY');
    if (!key) {
      throw new DomainError(
        'INTERNAL_SERVER_ERROR',
        'WEBHOOK_ENCRYPTION_KEY is not configured',
      );
    }
    return key;
  }

  private assertValidRegistrationUrl(rawUrl: string): string {
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      throw new DomainError(
        'BAD_USER_INPUT',
        'Webhook URL must be a valid absolute URL',
      );
    }

    if (parsed.username || parsed.password) {
      throw new DomainError(
        'BAD_USER_INPUT',
        'Webhook URL must not contain embedded credentials',
      );
    }

    const allowHttp =
      this.configService.get<string>('WEBHOOK_ALLOW_HTTP') === 'true' ||
      this.configService.get<string>('NODE_ENV') !== 'production';

    const simulatorEnabled =
      this.configService.get<string>('ENABLE_SIMULATOR') === 'true';
    const isSimulatorPath = parsed.pathname.startsWith(
      '/api/v1/simulator/webhook-sink/',
    );

    if (
      parsed.protocol !== 'https:' &&
      !((allowHttp || (simulatorEnabled && isSimulatorPath)) && parsed.protocol === 'http:')
    ) {
      throw new DomainError(
        'BAD_USER_INPUT',
        allowHttp
          ? 'Webhook URL must use https:// or http://'
          : 'Webhook URL must use https://',
      );
    }

    if (!parsed.hostname) {
      throw new DomainError(
        'BAD_USER_INPUT',
        'Webhook URL is missing a hostname',
      );
    }

    return parsed.toString();
  }

  async listEndpoints(projectId: string): Promise<WebhookEndpoint[]> {
    assertUuid(projectId, 'projectId');
    return this.prisma.webhookEndpoint.findMany({
      where: { projectId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
  }

  async createEndpoint(
    actorUserId: string,
    projectId: string,
    input: CreateWebhookEndpointInput,
  ): Promise<{ endpoint: WebhookEndpoint; signingSecret: string }> {
    assertUuid(projectId, 'projectId');
    const parsed = parseWithZod(createEndpointSchema, input);
    const normalizedUrl = this.assertValidRegistrationUrl(parsed.url);

    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { id: true, organizationId: true },
    });
    if (!project) {
      throw new DomainError('NOT_FOUND', 'Project not found');
    }

    const signingSecret = generateWebhookSecret();
    const signingSecretEncrypted = encryptAesGcm(
      signingSecret,
      this.getEncryptionKey(),
    );

    const endpoint = await this.prisma.$transaction(async (tx) => {
      const created = await tx.webhookEndpoint.create({
        data: {
          projectId: project.id,
          name: parsed.name,
          url: normalizedUrl,
          signingSecretEncrypted,
          subscribedEvents: parsed.subscribedEvents,
          isActive: true,
        },
      });

      await this.auditService.record(
        {
          organizationId: project.organizationId,
          projectId: project.id,
          actorUserId,
          action: 'webhook.endpoint_created',
          resourceType: 'WEBHOOK',
          resourceId: created.id,
          metadata: {
            name: created.name,
            url: created.url,
            subscribedEvents: parsed.subscribedEvents,
          },
        },
        tx,
      );

      return created;
    });

    return { endpoint, signingSecret };
  }

  async updateEndpoint(
    actorUserId: string,
    endpointId: string,
    input: UpdateWebhookEndpointInput,
    loaders?: DataLoaders,
  ): Promise<WebhookEndpoint> {
    assertUuid(endpointId, 'endpointId');
    const parsed = parseWithZod(updateEndpointSchema, {
      ...(input.name !== undefined && input.name !== null ? { name: input.name } : {}),
      ...(input.url !== undefined && input.url !== null ? { url: input.url } : {}),
      ...(input.subscribedEvents !== undefined && input.subscribedEvents !== null
        ? { subscribedEvents: input.subscribedEvents }
        : {}),
      ...(input.isActive !== undefined && input.isActive !== null
        ? { isActive: input.isActive }
        : {}),
    });

    const existing = await this.prisma.webhookEndpoint.findUnique({
      where: { id: endpointId },
      include: { project: { select: { organizationId: true } } },
    });
    if (!existing) {
      throw new DomainError('NOT_FOUND', 'Webhook endpoint not found');
    }

    await this.authorizationService.requireOrgRole(
      actorUserId,
      existing.project.organizationId,
      OrgRole.ADMIN,
      loaders,
    );

    const normalizedUrl = parsed.url
      ? this.assertValidRegistrationUrl(parsed.url)
      : undefined;

    const reactivating = parsed.isActive === true && !existing.isActive;

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.webhookEndpoint.update({
        where: { id: existing.id },
        data: {
          ...(parsed.name !== undefined ? { name: parsed.name } : {}),
          ...(normalizedUrl !== undefined ? { url: normalizedUrl } : {}),
          ...(parsed.subscribedEvents !== undefined
            ? { subscribedEvents: parsed.subscribedEvents }
            : {}),
          ...(parsed.isActive !== undefined ? { isActive: parsed.isActive } : {}),
          ...(reactivating
            ? { consecutiveFailures: 0, disabledReason: null }
            : {}),
        },
      });

      await this.auditService.record(
        {
          organizationId: existing.project.organizationId,
          projectId: existing.projectId,
          actorUserId,
          action: 'webhook.endpoint_updated',
          resourceType: 'WEBHOOK',
          resourceId: updated.id,
          metadata: {
            name: updated.name,
            url: updated.url,
            isActive: updated.isActive,
            reactivated: reactivating,
          },
        },
        tx,
      );

      return updated;
    });
  }

  async rotateSecret(
    actorUserId: string,
    endpointId: string,
    loaders?: DataLoaders,
  ): Promise<{ endpoint: WebhookEndpoint; signingSecret: string }> {
    assertUuid(endpointId, 'endpointId');
    const existing = await this.prisma.webhookEndpoint.findUnique({
      where: { id: endpointId },
      include: { project: { select: { organizationId: true } } },
    });
    if (!existing) {
      throw new DomainError('NOT_FOUND', 'Webhook endpoint not found');
    }

    await this.authorizationService.requireOrgRole(
      actorUserId,
      existing.project.organizationId,
      OrgRole.ADMIN,
      loaders,
    );

    const signingSecret = generateWebhookSecret();
    const signingSecretEncrypted = encryptAesGcm(
      signingSecret,
      this.getEncryptionKey(),
    );

    const endpoint = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.webhookEndpoint.update({
        where: { id: existing.id },
        data: { signingSecretEncrypted },
      });

      await this.auditService.record(
        {
          organizationId: existing.project.organizationId,
          projectId: existing.projectId,
          actorUserId,
          action: 'webhook.secret_rotated',
          resourceType: 'WEBHOOK',
          resourceId: updated.id,
          metadata: { name: updated.name },
        },
        tx,
      );

      return updated;
    });

    return { endpoint, signingSecret };
  }

  async deleteEndpoint(
    actorUserId: string,
    endpointId: string,
    loaders?: DataLoaders,
  ): Promise<boolean> {
    assertUuid(endpointId, 'endpointId');
    const existing = await this.prisma.webhookEndpoint.findUnique({
      where: { id: endpointId },
      include: { project: { select: { organizationId: true } } },
    });
    if (!existing) {
      throw new DomainError('NOT_FOUND', 'Webhook endpoint not found');
    }

    await this.authorizationService.requireOrgRole(
      actorUserId,
      existing.project.organizationId,
      OrgRole.ADMIN,
      loaders,
    );

    await this.prisma.$transaction(async (tx) => {
      await tx.webhookEndpoint.delete({ where: { id: existing.id } });

      await this.auditService.record(
        {
          organizationId: existing.project.organizationId,
          projectId: existing.projectId,
          actorUserId,
          action: 'webhook.endpoint_deleted',
          resourceType: 'WEBHOOK',
          resourceId: existing.id,
          metadata: { name: existing.name, url: existing.url },
        },
        tx,
      );
    });

    return true;
  }

  async listDeliveries(
    projectId: string,
    options: {
      endpointId?: string | null;
      status?: DeliveryStatus | null;
      first?: number | null;
      after?: string | null;
    } = {},
  ): Promise<WebhookDeliveryConnection> {
    assertUuid(projectId, 'projectId');
    if (options.endpointId) {
      assertUuid(options.endpointId, 'endpointId');
    }

    const limit = normalizePageSize(options.first);
    const cursorWhere = buildKeysetCursorWhere(options.after);

    const rows = await this.prisma.webhookDelivery.findMany({
      where: {
        projectId,
        ...(options.endpointId ? { webhookEndpointId: options.endpointId } : {}),
        ...(options.status ? { status: options.status } : {}),
        ...(cursorWhere ?? {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });

    return buildConnection(rows, limit);
  }

  async getDeliveryById(
    userId: string,
    deliveryId: string,
    loaders?: DataLoaders,
  ): Promise<WebhookDelivery> {
    assertUuid(deliveryId, 'deliveryId');
    const delivery = await this.prisma.webhookDelivery.findUnique({
      where: { id: deliveryId },
      include: { project: { select: { organizationId: true } } },
    });
    if (!delivery) {
      throw new DomainError('NOT_FOUND', 'Webhook delivery not found');
    }

    await this.authorizationService.requireOrgRole(
      userId,
      delivery.project.organizationId,
      OrgRole.VIEWER,
      loaders,
    );

    return delivery;
  }

  async replayDelivery(
    actorUserId: string,
    deliveryId: string,
    loaders?: DataLoaders,
  ): Promise<WebhookDelivery> {
    assertUuid(deliveryId, 'deliveryId');
    const existing = await this.prisma.webhookDelivery.findUnique({
      where: { id: deliveryId },
      include: {
        project: { select: { organizationId: true } },
        endpoint: { select: { id: true, isActive: true } },
      },
    });
    if (!existing) {
      throw new DomainError('NOT_FOUND', 'Webhook delivery not found');
    }

    await this.authorizationService.requireOrgRole(
      actorUserId,
      existing.project.organizationId,
      OrgRole.ADMIN,
      loaders,
    );

    if (!existing.endpoint.isActive) {
      throw new DomainError(
        'CONFLICT',
        'Webhook endpoint is disabled; re-enable it before replaying deliveries',
      );
    }

    return this.webhookQueueService.createReplayDelivery({
      originalDelivery: existing,
      organizationId: existing.project.organizationId,
      actorUserId,
    });
  }
}