import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { DeliveryStatus, Prisma, WebhookDelivery } from "@prisma/client";
import { UnrecoverableError } from "bullmq";
import { decryptAesGcm } from "../../common/crypto/crypto.util";
import {
  type SsrfValidationOptions,
  validateWebhookTargetUrl,
} from "../../common/security/ssrf.util";
import { buildWebhookHeaders } from "../../common/security/webhook-signature.util";
import { PrismaService } from "../../prisma/prisma.service";
import { AuditService } from "../audit/audit.service";
import {
  WEBHOOK_CIRCUIT_BREAKER_THRESHOLD,
  WEBHOOK_DEFAULT_BACKOFF_DELAY_MS,
  WEBHOOK_HTTP_TIMEOUT_MS,
  WEBHOOK_MAX_ATTEMPTS,
  WEBHOOK_MAX_RESPONSE_PREVIEW_BYTES,
} from "./webhook-queue.constants";
import { WebhookQueueService } from "./webhook-queue.service";

async function readTruncatedResponseBody(
  response: Response,
  maxBytes = WEBHOOK_MAX_RESPONSE_PREVIEW_BYTES,
): Promise<string | null> {
  if (!response.body) return null;

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (totalBytes < maxBytes) {
      const { done, value } = await reader.read();
      if (done || !value) break;

      const remaining = maxBytes - totalBytes;
      if (value.byteLength > remaining) {
        chunks.push(value.subarray(0, remaining));
        totalBytes += remaining;
        await reader.cancel().catch(() => undefined);
        break;
      }

      chunks.push(value);
      totalBytes += value.byteLength;
    }
  } catch {
    // Ignore stream cancellation / partial read errors
  } finally {
    reader.releaseLock();
  }

  if (chunks.length === 0) return null;
  return Buffer.concat(chunks, totalBytes).toString("utf8");
}

function classifyFetchError(err: unknown): {
  errorCode: string;
  errorMessage: string;
} {
  if (err instanceof Error) {
    if (err.name === "TimeoutError" || err.name === "AbortError") {
      return {
        errorCode: "TIMEOUT",
        errorMessage: `Webhook request timed out after ${WEBHOOK_HTTP_TIMEOUT_MS}ms`,
      };
    }
    return {
      errorCode: "NETWORK_ERROR",
      errorMessage: err.message || "Network error while delivering webhook",
    };
  }
  return {
    errorCode: "NETWORK_ERROR",
    errorMessage: String(err),
  };
}

@Injectable()
export class WebhookProcessorService {
  private readonly logger = new Logger(WebhookProcessorService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    private readonly auditService: AuditService,
    private readonly webhookQueueService: WebhookQueueService,
  ) {}

  private getSsrfOptions(): SsrfValidationOptions {
    return {
      allowHttp:
        this.configService.get<string>("WEBHOOK_ALLOW_HTTP") === "true" ||
        this.configService.get<string>("NODE_ENV") !== "production",
      allowPrivateIps:
        this.configService.get<string>("WEBHOOK_ALLOW_PRIVATE_IPS") === "true",
      enableSimulator:
        this.configService.get<string>("ENABLE_SIMULATOR") === "true",
      simulatorInternalBaseUrl: this.configService.get<string>(
        "SIMULATOR_INTERNAL_BASE_URL",
      ),
    };
  }

  private getTimeoutMs(): number {
    const configured = Number(
      this.configService.get<string>("WEBHOOK_HTTP_TIMEOUT_MS") ??
        WEBHOOK_HTTP_TIMEOUT_MS,
    );
    return Number.isFinite(configured) && configured >= 250
      ? configured
      : WEBHOOK_HTTP_TIMEOUT_MS;
  }

  private getBackoffBaseDelayMs(): number {
    const configured = Number(
      this.configService.get<string>("WEBHOOK_RETRY_BASE_DELAY_MS") ??
        WEBHOOK_DEFAULT_BACKOFF_DELAY_MS,
    );
    return Number.isFinite(configured) && configured >= 10
      ? configured
      : WEBHOOK_DEFAULT_BACKOFF_DELAY_MS;
  }

  private async incrementFailuresAndCheckCircuitBreaker(
    tx: Prisma.TransactionClient,
    params: {
      endpointId: string;
      organizationId: string;
      projectId: string;
      deliveryId: string;
    },
  ): Promise<void> {
    const updatedEndpoint = await tx.webhookEndpoint.update({
      where: { id: params.endpointId },
      data: { consecutiveFailures: { increment: 1 } },
    });

    if (
      updatedEndpoint.isActive &&
      updatedEndpoint.consecutiveFailures >= WEBHOOK_CIRCUIT_BREAKER_THRESHOLD
    ) {
      await tx.webhookEndpoint.update({
        where: { id: params.endpointId },
        data: {
          isActive: false,
          disabledReason: "CONSECUTIVE_FAILURES",
        },
      });

      await this.auditService.record(
        {
          organizationId: params.organizationId,
          projectId: params.projectId,
          action: "webhook.endpoint_auto_disabled",
          resourceType: "WEBHOOK",
          resourceId: params.endpointId,
          metadata: {
            reason: "CONSECUTIVE_FAILURES",
            consecutiveFailures: updatedEndpoint.consecutiveFailures,
            triggeringDeliveryId: params.deliveryId,
          },
        },
        tx,
      );

      this.logger.warn(
        `Circuit breaker tripped for webhook endpoint ${params.endpointId} after ${updatedEndpoint.consecutiveFailures} consecutive permanent failures`,
      );
    }
  }

  private async markPermanentFailure(params: {
    deliveryId: string;
    endpointId: string;
    organizationId: string;
    projectId: string;
    attemptNumber: number;
    durationMs: number;
    httpStatus?: number | null;
    responseBodyPreview?: string | null;
    errorCode: string;
    errorMessage: string;
    countTowardCircuitBreaker: boolean;
  }): Promise<WebhookDelivery> {
    const now = new Date();
    const updatedDelivery = await this.prisma.$transaction(async (tx) => {
      await tx.webhookDeliveryAttempt.create({
        data: {
          deliveryId: params.deliveryId,
          attemptNumber: params.attemptNumber,
          httpStatus: params.httpStatus ?? null,
          durationMs: params.durationMs,
          responseBodyPreview: params.responseBodyPreview ?? null,
          errorCode: params.errorCode,
          errorMessage: params.errorMessage,
        },
      });

      const updated = await tx.webhookDelivery.update({
        where: { id: params.deliveryId },
        data: {
          status: DeliveryStatus.FAILED_PERMANENT,
          attemptCount: params.attemptNumber,
          nextRetryAt: null,
          completedAt: now,
        },
      });

      if (params.countTowardCircuitBreaker) {
        await this.incrementFailuresAndCheckCircuitBreaker(tx, {
          endpointId: params.endpointId,
          organizationId: params.organizationId,
          projectId: params.projectId,
          deliveryId: params.deliveryId,
        });
      }

      return updated;
    });

    await this.webhookQueueService.emitDeliveryUpdate(updatedDelivery);
    return updatedDelivery;
  }

  /**
   * Executes a single webhook delivery attempt.
   * - Throws `UnrecoverableError` to immediately stop BullMQ retries (SSRF blocked, disabled endpoint, decrypt error).
   * - Throws a standard `Error` on retryable failures so BullMQ schedules exponential backoff + jitter.
   */
  async processDelivery(
    deliveryId: string,
    attemptNumber: number,
    maxAttempts = WEBHOOK_MAX_ATTEMPTS,
  ): Promise<void> {
    const startedAt = Date.now();

    const delivery = await this.prisma.webhookDelivery.findUnique({
      where: { id: deliveryId },
      include: {
        endpoint: true,
        project: { select: { organizationId: true } },
      },
    });

    if (!delivery) {
      this.logger.warn(`WebhookDelivery ${deliveryId} not found; skipping job`);
      return;
    }

    const { endpoint, project } = delivery;

    if (!endpoint.isActive) {
      const reason = `Webhook endpoint "${endpoint.name}" is disabled`;
      await this.markPermanentFailure({
        deliveryId: delivery.id,
        endpointId: endpoint.id,
        organizationId: project.organizationId,
        projectId: delivery.projectId,
        attemptNumber,
        durationMs: Date.now() - startedAt,
        errorCode: "ENDPOINT_DISABLED",
        errorMessage: reason,
        countTowardCircuitBreaker: false,
      });
      throw new UnrecoverableError(reason);
    }

    // 1. Decrypt signing secret
    let signingSecret: string;
    try {
      const encryptionKey = this.configService.get<string>(
        "WEBHOOK_ENCRYPTION_KEY",
      );
      if (!encryptionKey) {
        throw new Error("WEBHOOK_ENCRYPTION_KEY is not configured");
      }
      signingSecret = decryptAesGcm(
        endpoint.signingSecretEncrypted,
        encryptionKey,
      );
    } catch (err) {
      const reason =
        err instanceof Error ? err.message : "Failed to decrypt signing secret";
      await this.markPermanentFailure({
        deliveryId: delivery.id,
        endpointId: endpoint.id,
        organizationId: project.organizationId,
        projectId: delivery.projectId,
        attemptNumber,
        durationMs: Date.now() - startedAt,
        errorCode: "SECRET_DECRYPTION_FAILED",
        errorMessage: reason,
        countTowardCircuitBreaker: false,
      });
      throw new UnrecoverableError(reason);
    }

    // 2. Enforce SSRF DNS/IP validation right before opening any outbound socket
    const ssrf = await validateWebhookTargetUrl(
      endpoint.url,
      this.getSsrfOptions(),
    );
    if (!ssrf.ok) {
      await this.markPermanentFailure({
        deliveryId: delivery.id,
        endpointId: endpoint.id,
        organizationId: project.organizationId,
        projectId: delivery.projectId,
        attemptNumber,
        durationMs: Date.now() - startedAt,
        errorCode: ssrf.errorCode,
        errorMessage: ssrf.reason,
        countTowardCircuitBreaker: true,
      });
      throw new UnrecoverableError(ssrf.reason);
    }

    // 3. Sign payload and execute outbound HTTP POST
    const rawBody = JSON.stringify(delivery.payload);
    const headers = buildWebhookHeaders({
      deliveryId: delivery.id,
      eventType: delivery.eventType,
      rawBody,
      secret: signingSecret,
    });

    const timeoutMs = this.getTimeoutMs();
    let httpStatus: number | null = null;
    let responseBodyPreview: string | null = null;
    let errorCode: string | null = null;
    let errorMessage: string | null = null;

    try {
      const response = await fetch(ssrf.url.toString(), {
        method: "POST",
        headers,
        body: rawBody,
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
      });

      httpStatus = response.status;
      responseBodyPreview = await readTruncatedResponseBody(
        response,
        WEBHOOK_MAX_RESPONSE_PREVIEW_BYTES,
      );

      if (response.status >= 200 && response.status < 300) {
        const durationMs = Date.now() - startedAt;
        const now = new Date();

        const updatedDelivery = await this.prisma.$transaction(async (tx) => {
          await tx.webhookDeliveryAttempt.create({
            data: {
              deliveryId: delivery.id,
              attemptNumber,
              httpStatus,
              durationMs,
              responseBodyPreview,
            },
          });

          const updated = await tx.webhookDelivery.update({
            where: { id: delivery.id },
            data: {
              status: DeliveryStatus.SUCCEEDED,
              attemptCount: attemptNumber,
              nextRetryAt: null,
              completedAt: now,
            },
          });

          if (endpoint.consecutiveFailures > 0) {
            await tx.webhookEndpoint.update({
              where: { id: endpoint.id },
              data: { consecutiveFailures: 0 },
            });
          }

          return updated;
        });

        await this.webhookQueueService.emitDeliveryUpdate(updatedDelivery);
        return;
      }

      if (response.status >= 300 && response.status < 400) {
        errorCode = "REDIRECT_NOT_ALLOWED";
        errorMessage = `HTTP redirects are disabled for webhook deliveries (status ${response.status})`;
      } else {
        errorCode = "HTTP_ERROR";
        errorMessage = `Webhook endpoint responded with HTTP ${response.status}`;
      }
    } catch (err) {
      const classified = classifyFetchError(err);
      errorCode = classified.errorCode;
      errorMessage = classified.errorMessage;
    }

    // 4. Record failed attempt and either schedule retry or mark FAILED_PERMANENT
    const durationMs = Date.now() - startedAt;
    const isFinalAttempt = attemptNumber >= maxAttempts;

    if (isFinalAttempt) {
      await this.markPermanentFailure({
        deliveryId: delivery.id,
        endpointId: endpoint.id,
        organizationId: project.organizationId,
        projectId: delivery.projectId,
        attemptNumber,
        durationMs,
        httpStatus,
        responseBodyPreview,
        errorCode: errorCode ?? "DELIVERY_FAILED",
        errorMessage: errorMessage ?? "Webhook delivery failed",
        countTowardCircuitBreaker: true,
      });

      throw new Error(errorMessage ?? "Webhook delivery failed permanently");
    }

    const baseDelayMs = this.getBackoffBaseDelayMs();
    const estimatedDelayMs = baseDelayMs * Math.pow(2, attemptNumber - 1);
    const nextRetryAt = new Date(Date.now() + estimatedDelayMs);

    const updatedDelivery = await this.prisma.$transaction(async (tx) => {
      await tx.webhookDeliveryAttempt.create({
        data: {
          deliveryId: delivery.id,
          attemptNumber,
          httpStatus,
          durationMs,
          responseBodyPreview,
          errorCode,
          errorMessage,
        },
      });

      return tx.webhookDelivery.update({
        where: { id: delivery.id },
        data: {
          status: DeliveryStatus.RETRYING,
          attemptCount: attemptNumber,
          nextRetryAt,
        },
      });
    });

    await this.webhookQueueService.emitDeliveryUpdate(updatedDelivery);
    throw new Error(errorMessage ?? "Webhook delivery failed; retrying");
  }
}
