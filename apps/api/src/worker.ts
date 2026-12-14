import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { Logger } from "nestjs-pino";
import { AppModule } from "./app.module";
import { WebhookWorkerService } from "./modules/webhooks/webhook-worker.service";

/**
 * Standalone BullMQ webhook worker entrypoint.
 * Webhook processors will be registered here in Day 7.
 */
async function bootstrapWorker() {
  const app = await NestFactory.createApplicationContext(AppModule, {
    bufferLogs: true,
  });
  const logger = app.get(Logger);
  app.useLogger(logger);

  const workerService = app.get(WebhookWorkerService);
  await workerService.start();
  logger.log("SchemaHub BullMQ webhook worker started");

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.log(`Received ${signal}; draining SchemaHub webhook worker...`);
    try {
      await app.close();
      process.exit(0);
    } catch (err) {
      logger.error(
        `Error shutting down SchemaHub worker: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      process.exit(1);
    }
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

bootstrapWorker();
