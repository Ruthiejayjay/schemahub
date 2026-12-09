import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module';

/**
 * Standalone BullMQ webhook worker entrypoint.
 * Webhook processors will be registered here in Day 7.
 */
async function bootstrapWorker() {
  const app = await NestFactory.createApplicationContext(AppModule, {
    bufferLogs: true,
  });
  const logger = app.get(Logger);
  logger.log('SchemaHub BullMQ worker context initialized');

  const shutdown = async () => {
    logger.log('Shutting down SchemaHub worker...');
    await app.close();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

bootstrapWorker();
