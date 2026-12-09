import { Controller, Get } from "@nestjs/common";
import { listSupportedFormats } from "@schemahub/schema-engine";
import { PrismaService } from "../prisma/prisma.service";
import { RedisService } from "../redis/redis.service";

@Controller("health")
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  @Get()
  async check() {
    let dbStatus: "up" | "down" = "up";
    try {
      await this.prisma.$queryRaw`SELECT 1`;
    } catch {
      dbStatus = "down";
    }

    const redisOk = await this.redis.ping();
    const redisStatus: 'up' | 'down' = redisOk ? 'up' : 'down'; 

    return {
      status: dbStatus === "up" && redisStatus === "up" ? "ok" : "degraded",
      service: "schemahub-api",
      database: dbStatus,
      redis: redisStatus,
      supportedFormats: listSupportedFormats(),
      timestamp: new Date().toISOString(),
    };
  }
}
