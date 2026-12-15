import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { Job, Worker } from "bullmq";
import {
  buildBullMqConnection,
  WEBHOOK_DELIVERY_QUEUE,
  WEBHOOK_MAX_ATTEMPTS,
  WebhookDeliveryJobData,
} from "./webhook-queue.constants";
import { ConfigService } from "@nestjs/config";
import { WebhookProcessorService } from "./webhook-processor.service";

@Injectable()
export class WebhookWorkerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WebhookWorkerService.name);
  private worker: Worker<WebhookDeliveryJobData> | null = null;

  constructor(
    private readonly configService: ConfigService,
    private readonly processor: WebhookProcessorService,
  ) {}

  async onModuleInit(): Promise<void> {
    if (
      this.configService.get<string>("ENABLE_EMBEDDED_WEBHOOK_WORKER") ===
      "true"
    ) {
      await this.start();
    }
  }

  async start(): Promise<void> {
    if (this.worker) return;

    const redisUrl =
      this.configService.get<string>("REDIS_URL") ?? "redis://localhost:6379";
    const configuredConcurrency = Number(
      this.configService.get<string>("WEBHOOK_WORKER_CONCURRENCY") ?? 5,
    );
    const concurrency =
      Number.isFinite(configuredConcurrency) && configuredConcurrency >= 1
        ? configuredConcurrency
        : 5;

    const worker = new Worker<WebhookDeliveryJobData>(
      WEBHOOK_DELIVERY_QUEUE,
      async (job: Job<WebhookDeliveryJobData>) => {
        const attemptNumber = job.attemptsMade + 1;
        const maxAttempts = job.opts.attempts ?? WEBHOOK_MAX_ATTEMPTS;
        await this.processor.processDelivery(
          job.data.deliveryId,
          attemptNumber,
          maxAttempts,
        );
      },
      {
        connection: buildBullMqConnection(redisUrl),
        concurrency,
      },
    );

    worker.on("failed", (job, err) => {
      this.logger.warn(
        `Webhook job ${job?.id ?? "unknown"} attempt ${
          job?.attemptsMade ?? 0
        }/${job?.opts.attempts ?? WEBHOOK_MAX_ATTEMPTS} failed: ${err.message}`,
      );
    });

    worker.on("error", (err) => {
      this.logger.error(`BullMQ webhook worker error: ${err.message}`);
    });

    this.worker = worker;
    await worker.waitUntilReady();
    this.logger.log(
      `BullMQ webhook worker listening on queue "${WEBHOOK_DELIVERY_QUEUE}" (concurrency=${concurrency})`,
    );
  }

  async stop(): Promise<void> {
    if (!this.worker) return;
    const active = this.worker;
    this.worker = null;
    await active.close();
  }

  async onModuleDestroy(): Promise<void> {
    await this.stop();
  }
}
