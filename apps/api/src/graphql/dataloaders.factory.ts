import { Injectable } from "@nestjs/common";
import {
  ApiKey,
  Organization,
  OrganizationMember,
  OrgRole,
  Project,
  ProposalReview,
  SchemaChange,
  SchemaProposal,
  SchemaVersion,
  User,
} from "@prisma/client";
import DataLoader from "dataloader";
import { PrismaService } from "../prisma/prisma.service";
import { WebhookDeliveryAttempt, WebhookEndpoint } from "@prisma/client";

export interface VersionChangeCounts {
  breaking: number;
  dangerous: number;
  safe: number;
}

export interface DataLoaders {
  userById: DataLoader<string, User | null>;
  organizationById: DataLoader<string, Organization | null>;
  projectById: DataLoader<string, Project | null>;
  versionById: DataLoader<string, SchemaVersion | null>;
  apiKeyById: DataLoader<string, ApiKey | null>;
  proposalById: DataLoader<string, SchemaProposal | null>;
  memberRoleByOrgAndUser: DataLoader<string, OrgRole | null>;
  membersByOrgId: DataLoader<string, OrganizationMember[]>;
  projectsByOrgId: DataLoader<string, Project[]>;
  memberCountByOrgId: DataLoader<string, number>;
  projectCountByOrgId: DataLoader<string, number>;
  changeCountsByVersionId: DataLoader<string, VersionChangeCounts>;
  changesByVersionId: DataLoader<string, SchemaChange[]>;
  changesByProposalId: DataLoader<string, SchemaChange[]>;
  reviewsByProposalId: DataLoader<string, ProposalReview[]>;
  webhookEndpointById: DataLoader<string, WebhookEndpoint | null>;
  attemptsByDeliveryId: DataLoader<string, WebhookDeliveryAttempt[]>;
}

export function orgUserKey(organizationId: string, userId: string): string {
  return `${organizationId}:${userId}`;
}

@Injectable()
export class DataLoaderFactory {
  constructor(private readonly prisma: PrismaService) {}

  createLoaders(): DataLoaders {
    return {
      userById: new DataLoader<string, User | null>(async (ids) => {
        const rows = await this.prisma.user.findMany({
          where: { id: { in: [...new Set(ids)] } },
        });
        const map = new Map(rows.map((u) => [u.id, u]));
        return ids.map((id) => map.get(id) ?? null);
      }),

      organizationById: new DataLoader<string, Organization | null>(
        async (ids) => {
          const rows = await this.prisma.organization.findMany({
            where: { id: { in: [...new Set(ids)] } },
          });
          const map = new Map(rows.map((o) => [o.id, o]));
          return ids.map((id) => map.get(id) ?? null);
        },
      ),

      projectById: new DataLoader<string, Project | null>(async (ids) => {
        const rows = await this.prisma.project.findMany({
          where: { id: { in: [...new Set(ids)] } },
        });
        const map = new Map(rows.map((p) => [p.id, p]));
        return ids.map((id) => map.get(id) ?? null);
      }),

      versionById: new DataLoader<string, SchemaVersion | null>(async (ids) => {
        const rows = await this.prisma.schemaVersion.findMany({
          where: { id: { in: [...new Set(ids)] } },
        });
        const map = new Map(rows.map((v) => [v.id, v]));
        return ids.map((id) => map.get(id) ?? null);
      }),

      apiKeyById: new DataLoader<string, ApiKey | null>(async (ids) => {
        const rows = await this.prisma.apiKey.findMany({
          where: { id: { in: [...new Set(ids)] } },
        });
        const map = new Map(rows.map((k) => [k.id, k]));
        return ids.map((id) => map.get(id) ?? null);
      }),

      proposalById: new DataLoader<string, SchemaProposal | null>(
        async (ids) => {
          const rows = await this.prisma.schemaProposal.findMany({
            where: { id: { in: [...new Set(ids)] } },
          });
          const map = new Map(rows.map((p) => [p.id, p]));
          return ids.map((id) => map.get(id) ?? null);
        },
      ),

      memberRoleByOrgAndUser: new DataLoader<string, OrgRole | null>(
        async (keys) => {
          const uniqueKeys = [...new Set(keys)];
          const pairs = uniqueKeys.map((key) => {
            const [organizationId, userId] = key.split(":");
            return { organizationId, userId };
          });
          const rows = await this.prisma.organizationMember.findMany({
            where: { OR: pairs },
            select: { organizationId: true, userId: true, role: true },
          });
          const map = new Map(
            rows.map((r) => [orgUserKey(r.organizationId, r.userId), r.role]),
          );
          return keys.map((k) => map.get(k) ?? null);
        },
      ),

      membersByOrgId: new DataLoader<string, OrganizationMember[]>(
        async (orgIds) => {
          const rows = await this.prisma.organizationMember.findMany({
            where: { organizationId: { in: [...new Set(orgIds)] } },
            orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          });
          const map = new Map<string, OrganizationMember[]>();
          for (const row of rows) {
            const list = map.get(row.organizationId) ?? [];
            list.push(row);
            map.set(row.organizationId, list);
          }
          return orgIds.map((id) => map.get(id) ?? []);
        },
      ),

      projectsByOrgId: new DataLoader<string, Project[]>(async (orgIds) => {
        const rows = await this.prisma.project.findMany({
          where: { organizationId: { in: [...new Set(orgIds)] } },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        });
        const map = new Map<string, Project[]>();
        for (const row of rows) {
          const list = map.get(row.organizationId) ?? [];
          list.push(row);
          map.set(row.organizationId, list);
        }
        return orgIds.map((id) => map.get(id) ?? []);
      }),

      memberCountByOrgId: new DataLoader<string, number>(async (orgIds) => {
        const grouped = await this.prisma.organizationMember.groupBy({
          by: ["organizationId"],
          where: { organizationId: { in: [...new Set(orgIds)] } },
          _count: { _all: true },
        });
        const map = new Map(
          grouped.map((g) => [g.organizationId, g._count._all]),
        );
        return orgIds.map((id) => map.get(id) ?? 0);
      }),

      projectCountByOrgId: new DataLoader<string, number>(async (orgIds) => {
        const grouped = await this.prisma.project.groupBy({
          by: ["organizationId"],
          where: { organizationId: { in: [...new Set(orgIds)] } },
          _count: { _all: true },
        });
        const map = new Map(
          grouped.map((g) => [g.organizationId, g._count._all]),
        );
        return orgIds.map((id) => map.get(id) ?? 0);
      }),

      changeCountsByVersionId: new DataLoader<string, VersionChangeCounts>(
        async (versionIds) => {
          const rows = await this.prisma.schemaVersion.findMany({
            where: { id: { in: [...new Set(versionIds)] } },
            select: {
              id: true,
              breakingCount: true,
              dangerousCount: true,
              safeCount: true,
            },
          });
          const map = new Map(
            rows.map((v) => [
              v.id,
              {
                breaking: v.breakingCount,
                dangerous: v.dangerousCount,
                safe: v.safeCount,
              },
            ]),
          );
          return versionIds.map(
            (id) => map.get(id) ?? { breaking: 0, dangerous: 0, safe: 0 },
          );
        },
      ),

      changesByVersionId: new DataLoader<string, SchemaChange[]>(
        async (versionIds) => {
          const rows = await this.prisma.schemaChange.findMany({
            where: { schemaVersionId: { in: [...new Set(versionIds)] } },
            orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          });
          const map = new Map<string, SchemaChange[]>();
          for (const row of rows) {
            if (!row.schemaVersionId) continue;
            const list = map.get(row.schemaVersionId) ?? [];
            list.push(row);
            map.set(row.schemaVersionId, list);
          }
          return versionIds.map((id) => map.get(id) ?? []);
        },
      ),

      changesByProposalId: new DataLoader<string, SchemaChange[]>(
        async (proposalIds) => {
          const rows = await this.prisma.schemaChange.findMany({
            where: { proposalId: { in: [...new Set(proposalIds)] } },
            orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          });
          const map = new Map<string, SchemaChange[]>();
          for (const row of rows) {
            if (!row.proposalId) continue;
            const list = map.get(row.proposalId) ?? [];
            list.push(row);
            map.set(row.proposalId, list);
          }
          return proposalIds.map((id) => map.get(id) ?? []);
        },
      ),

      reviewsByProposalId: new DataLoader<string, ProposalReview[]>(
        async (proposalIds) => {
          const rows = await this.prisma.proposalReview.findMany({
            where: { proposalId: { in: [...new Set(proposalIds)] } },
            orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          });
          const map = new Map<string, ProposalReview[]>();
          for (const row of rows) {
            const list = map.get(row.proposalId) ?? [];
            list.push(row);
            map.set(row.proposalId, list);
          }
          return proposalIds.map((id) => map.get(id) ?? []);
        },
      ),

      webhookEndpointById: new DataLoader<string, WebhookEndpoint | null>(
        async (ids) => {
          const rows = await this.prisma.webhookEndpoint.findMany({
            where: { id: { in: [...new Set(ids)] } },
          });
          const map = new Map(rows.map((e) => [e.id, e]));
          return ids.map((id) => map.get(id) ?? null);
        },
      ),

      attemptsByDeliveryId: new DataLoader<string, WebhookDeliveryAttempt[]>(
        async (deliveryIds) => {
          const rows = await this.prisma.webhookDeliveryAttempt.findMany({
            where: { deliveryId: { in: [...new Set(deliveryIds)] } },
            orderBy: [{ attemptNumber: "asc" }, { id: "asc" }],
          });
          const map = new Map<string, WebhookDeliveryAttempt[]>();
          for (const row of rows) {
            const list = map.get(row.deliveryId) ?? [];
            list.push(row);
            map.set(row.deliveryId, list);
          }
          return deliveryIds.map((id) => map.get(id) ?? []);
        },
      ),
    };
  }
}
