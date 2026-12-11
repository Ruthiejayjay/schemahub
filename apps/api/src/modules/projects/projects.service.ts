import { Injectable } from "@nestjs/common";
import { OrgRole, Project, SchemaFormat } from "@prisma/client";
import { z } from "zod";
import { DomainError } from "../../common/errors/domain.error";
import {
  buildConnection,
  buildKeysetCursorWhere,
  normalizePageSize,
} from "../../common/pagination/cursor.util";
import {
  assertUuid,
  parseWithZod,
  SLUG_REGEX,
  slugify,
} from "../../common/validation/zod.util";
import type { DataLoaders } from "../../graphql/dataloaders.factory";
import { PrismaService } from "../../prisma/prisma.service";
import { AuditService } from "../audit/audit.service";
import { AuthorizationService } from "../auth/authorization.service";
import {
  DEFAULT_GOVERNANCE_POLICY,
  mergeGovernancePolicy,
  toPrismaPolicyJson,
} from "./governance-policy.util";
import {
  CreateProjectInput,
  ProjectConnection,
  UpdateProjectInput,
} from "./projects.models";

const optionalHttpUrl = z
  .string()
  .trim()
  .max(500)
  .refine(
    (val) => val.length === 0 || /^https?:\/\/.+/.test(val),
    "Target endpoint URL must start with http:// or https://",
  )
  .transform((val) => (val.length === 0 ? null : val))
  .nullable()
  .optional();

const createProjectSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Project name must be at least 2 characters")
    .max(120, "Project name must be 120 characters or fewer"),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .min(2, "Slug must be at least 2 characters")
    .max(80, "Slug must be 80 characters or fewer")
    .regex(SLUG_REGEX, "Slug must be lowercase alphanumeric with hyphens"),
  schemaFormat: z.nativeEnum(SchemaFormat).default(SchemaFormat.GRAPHQL_SDL),
  description: z.string().trim().max(2000).nullable().optional(),
  targetEndpointUrl: optionalHttpUrl,
});

const updateProjectSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  description: z.string().trim().max(2000).nullable().optional(),
  targetEndpointUrl: optionalHttpUrl,
});

@Injectable()
export class ProjectsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly authorizationService: AuthorizationService,
  ) {}

  async listByOrganization(
    organizationId: string,
    first?: number | null,
    after?: string | null,
  ): Promise<ProjectConnection> {
    assertUuid(organizationId, "organizationId");
    const limit = normalizePageSize(first);
    const cursorWhere = buildKeysetCursorWhere(after);

    const rows = await this.prisma.project.findMany({
      where: {
        organizationId,
        ...(cursorWhere ?? {}),
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: limit + 1,
    });

    return buildConnection(rows, limit);
  }

  async findBySlugsForUser(
    userId: string,
    orgSlug: string,
    projectSlug: string,
    loaders?: DataLoaders,
  ): Promise<Project> {
    const org = await this.prisma.organization.findUnique({
      where: { slug: orgSlug.trim().toLowerCase() },
      select: { id: true },
    });
    if (!org) {
      throw new DomainError("NOT_FOUND", "Organization not found");
    }

    await this.authorizationService.requireOrgRole(
      userId,
      org.id,
      OrgRole.VIEWER,
      loaders,
    );

    const project = await this.prisma.project.findUnique({
      where: {
        organizationId_slug: {
          organizationId: org.id,
          slug: projectSlug.trim().toLowerCase(),
        },
      },
    });
    if (!project) {
      throw new DomainError("NOT_FOUND", "Project not found");
    }

    return project;
  }

  async findById(projectId: string, loaders?: DataLoaders): Promise<Project> {
    assertUuid(projectId, "projectId");
    const project = loaders
      ? await loaders.projectById.load(projectId)
      : await this.prisma.project.findUnique({ where: { id: projectId } });
    if (!project) {
      throw new DomainError("NOT_FOUND", "Project not found");
    }
    return project;
  }

  async create(
    actorUserId: string,
    organizationId: string,
    input: CreateProjectInput,
  ): Promise<Project> {
    assertUuid(organizationId, "organizationId");
    const derivedSlug = input.slug ? input.slug : slugify(input.name);
    const parsed = parseWithZod(createProjectSchema, {
      name: input.name,
      slug: derivedSlug,
      schemaFormat: input.schemaFormat ?? SchemaFormat.GRAPHQL_SDL,
      description: input.description,
      targetEndpointUrl: input.targetEndpointUrl,
    });

    const existing = await this.prisma.project.findUnique({
      where: {
        organizationId_slug: { organizationId, slug: parsed.slug },
      },
      select: { id: true },
    });
    if (existing) {
      throw new DomainError(
        "CONFLICT",
        `A project with slug "${parsed.slug}" already exists in this organization`,
      );
    }

    const policy = mergeGovernancePolicy(
      DEFAULT_GOVERNANCE_POLICY,
      input.governancePolicy,
    );

    return this.prisma.$transaction(async (tx) => {
      const project = await tx.project.create({
        data: {
          organizationId,
          name: parsed.name,
          slug: parsed.slug,
          schemaFormat: parsed.schemaFormat,
          description: parsed.description ?? null,
          targetEndpointUrl: parsed.targetEndpointUrl ?? null,
          governancePolicy: toPrismaPolicyJson(policy),
        },
      });

      await this.auditService.record(
        {
          organizationId,
          projectId: project.id,
          actorUserId,
          action: "project.created",
          resourceType: "PROJECT",
          resourceId: project.id,
          metadata: {
            name: project.name,
            slug: project.slug,
            schemaFormat: project.schemaFormat,
          },
        },
        tx,
      );

      return project;
    });
  }

  async update(
    actorUserId: string,
    projectId: string,
    input: UpdateProjectInput,
  ): Promise<Project> {
    assertUuid(projectId, "projectId");

    if (
      input.name === undefined &&
      input.description === undefined &&
      input.targetEndpointUrl === undefined &&
      input.governancePolicy === undefined
    ) {
      throw new DomainError(
        "BAD_USER_INPUT",
        "Provide at least one field to update",
      );
    }

    const parsed = parseWithZod(updateProjectSchema, {
      ...(input.name !== undefined && input.name !== null
        ? { name: input.name }
        : {}),
      ...(input.description !== undefined
        ? { description: input.description }
        : {}),
      ...(input.targetEndpointUrl !== undefined
        ? { targetEndpointUrl: input.targetEndpointUrl }
        : {}),
    });

    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.project.findUnique({
        where: { id: projectId },
      });
      if (!existing) {
        throw new DomainError("NOT_FOUND", "Project not found");
      }

      const nextPolicy = input.governancePolicy
        ? mergeGovernancePolicy(
            existing.governancePolicy,
            input.governancePolicy,
          )
        : undefined;

      const updated = await tx.project.update({
        where: { id: projectId },
        data: {
          ...(parsed.name !== undefined ? { name: parsed.name } : {}),
          ...(parsed.description !== undefined
            ? { description: parsed.description }
            : {}),
          ...(parsed.targetEndpointUrl !== undefined
            ? { targetEndpointUrl: parsed.targetEndpointUrl }
            : {}),
          ...(nextPolicy
            ? { governancePolicy: toPrismaPolicyJson(nextPolicy) }
            : {}),
        },
      });

      await this.auditService.record(
        {
          organizationId: updated.organizationId,
          projectId: updated.id,
          actorUserId,
          action: "project.updated",
          resourceType: "PROJECT",
          resourceId: updated.id,
          metadata: {
            updatedFields: Object.keys(input).filter(
              (k) => input[k as keyof UpdateProjectInput] !== undefined,
            ),
          },
        },
        tx,
      );

      return updated;
    });
  }

  async delete(actorUserId: string, projectId: string): Promise<boolean> {
    assertUuid(projectId, "projectId");
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.project.findUnique({
        where: { id: projectId },
      });
      if (!existing) {
        throw new DomainError("NOT_FOUND", "Project not found");
      }

      await this.auditService.record(
        {
          organizationId: existing.organizationId,
          projectId: null, // project is being deleted
          actorUserId,
          action: "project.deleted",
          resourceType: "PROJECT",
          resourceId: existing.id,
          metadata: { name: existing.name, slug: existing.slug },
        },
        tx,
      );

      await tx.project.delete({ where: { id: projectId } });
      return true;
    });
  }
}
