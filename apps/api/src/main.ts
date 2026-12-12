import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module';
import { DomainErrorHttpFilter } from './common/errors/domain-http.filter';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bufferLogs: true,
  });
  app.useLogger(app.get(Logger));
  app.useBodyParser('json', { limit: '3mb' });
  app.use(cookieParser());
  app.useGlobalFilters(new DomainErrorHttpFilter());
  const enableSandbox =
    process.env.NODE_ENV !== 'production' ||
    process.env.ENABLE_GRAPHQL_SANDBOX === 'true';
  const allowedOrigins = [
    ...(process.env.CORS_ORIGIN ?? 'http://localhost:3000').split(','),
    ...(enableSandbox
      ? [
          'https://studio.apollographql.com',
          'https://sandbox.embed.apollographql.com',
        ]
      : []),
  ];

  app.enableCors({
    origin: allowedOrigins,
    credentials: true,
  });

  const port = Number(process.env.PORT ?? process.env.API_PORT ?? 4000);
  await app.listen(port);
}

bootstrap();
