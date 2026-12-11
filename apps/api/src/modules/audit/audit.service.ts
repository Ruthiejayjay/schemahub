import { Injectable } from "@nestjs/common";
import type { AuditLog, Prisma } from "@prisma/client";
import {
  buildConnection,
  buildKeysetCursorWhere,
  normalizePageSize,
} from "../../common/pagination/cursor.util";
import { assertUuid } from "../../common/validation/zod.util";
import { PrismaService } from "../../prisma/prisma.service";
import { AuditLogConnection } from "./audit.models";

export type AuditResourceType =
  | "ORGANIZATION"
  | "ORGANIZATION_MEMBER"
  | "PROJECT"
  | "API_KEY"
  | "SCHEMA_VERSION"
  | "PROPOSAL"
  | "WEBHOOK";

export interface RecordAuditInput {
  organizationId: string;
  projectId?: string | null;
  actorUserId?: string | null;
  actorApiKeyId?: string | null;
  action: string;
  resourceType: AuditResourceType;
  resourceId: string;
  metadata?: Prisma.InputJsonValue;
}

type DbClient = PrismaService | Prisma.TransactionClient;

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async record(
    input: RecordAuditInput,
    tx?: Prisma.TransactionClient,
  ): Promise<AuditLog> {
    const db: DbClient = tx ?? this.prisma;
    return db.auditLog.create({
      data: {
        organizationId: input.organizationId,
        projectId: input.projectId ?? null,
        actorUserId: input.actorUserId ?? null,
        actorApiKeyId: input.actorApiKeyId ?? null,
        action: input.action,
        resourceType: input.resourceType,
        resourceId: input.resourceId,
        metadata: input.metadata ?? {},
      },
    });
  }

  async listByOrganization(
    organizationId: string,
    first?: number | null,
    after?: string | null,
  ): Promise<AuditLogConnection> {
    assertUuid(organizationId, "organizationId");
    const limit = normalizePageSize(first);
    const cursorWhere = buildKeysetCursorWhere(after);

    const rows = await this.prisma.auditLog.findMany({
      where: {
        organizationId,
        ...(cursorWhere ?? {}),
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: limit + 1,
    });

    return buildConnection(rows, limit);
  }

  async listByProject(
    projectId: string,
    first?: number | null,
    after?: string | null,
  ): Promise<AuditLogConnection> {
    assertUuid(projectId, "projectId");
    const limit = normalizePageSize(first);
    const cursorWhere = buildKeysetCursorWhere(after);

    const rows = await this.prisma.auditLog.findMany({
      where: {
        projectId,
        ...(cursorWhere ?? {}),
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: limit + 1,
    });

    return buildConnection(rows, limit);
  }
}
