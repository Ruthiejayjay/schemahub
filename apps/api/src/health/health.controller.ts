import { Controller, Get } from '@nestjs/common';
import { listSupportedFormats } from '@schemahub/schema-engine';
import { PrismaService } from '../prisma/prisma.service';

@Controller('health')
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async check() {
    let dbStatus: 'up' | 'down' = 'up';
    try {
      await this.prisma.$queryRaw`SELECT 1`;
    } catch {
      dbStatus = 'down';
    }

    return {
      status: dbStatus === 'up' ? 'ok' : 'degraded',
      service: 'schemahub-api',
      database: dbStatus,
      supportedFormats: listSupportedFormats(),
      timestamp: new Date().toISOString(),
    };
  }
}
