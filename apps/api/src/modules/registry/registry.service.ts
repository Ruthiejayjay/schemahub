import { Injectable, Logger } from "@nestjs/common";
import { OrgRole, Prisma, Project, SchemaVersion } from "@prisma/client";
import type { DocTree, SchemaChangeRecord } from "@schemahub/schema-engine";
import { z } from "zod";
import type { ApiKeyPrincipal } from "../../common/auth/auth.types";
import { DomainError } from "../../common/errors/domain.error";
import {
  buildConnection,
  buildKeysetCursorWhere,
  normalizePageSize,
} from "../../common/pagination/cursor.util";
import { assertUuid, parseWithZod } from "../../common/validation/zod.util";
import type { DataLoaders } from "../../graphql/dataloaders.factory";
import { LintSeverityEnum } from "../../graphql/enums";
import { PrismaService } from "../../prisma/prisma.service";
import { AuditService } from "../audit/audit.service";
import { AuthorizationService } from "../auth/authorization.service";
import { normalizeGovernancePolicy } from "../projects/governance-policy.util";
import {
  CheckSchemaInput,
  PublishSchemaInput,
  SchemaCheckResultModel,
  SchemaDiffResultModel,
  SchemaVersionConnection,
} from "./registry.models";
import {
  evaluatePolicyGate,
  getAdapterOrThrow,
  GIT_SHA_REGEX,
  mapChangeCriticality,
  mapEngineLintDiagnostics,
  MAX_SDL_BYTES,
  type NormalizedLintDiagnostic,
  summarizeChanges,
} from "./registry.util";
import { WebhookQueueService } from "../webhooks/webhook-queue.service";
import { PubSubService } from "../../redis/pubsub.service";
import { PUBSUB_CHANNELS } from "../../redis/pubsub.channels";

const sdlStringSchema = z
  .string()
  .refine((val) => val.trim().length > 0, "Schema SDL must not be empty")
  .refine(
    (val) => Buffer.byteLength(val, "utf8") <= MAX_SDL_BYTES,
    `Schema SDL must not exceed ${MAX_SDL_BYTES / (1024 * 1024)} MB`,
  );

export const checkSchemaInputSchema = z.object({
  sdl: sdlStringSchema,
});

export const publishSchemaInputSchema = z.object({
  sdl: sdlStringSchema,
  commitMessage: z
    .string()
    .trim()
    .max(500, "Commit message must be 500 characters or fewer")
    .transform((v) => (v.length === 0 ? null : v))
    .nullable()
    .optional(),
  gitSha: z
    .string()
    .trim()
    .transform((v) => (v.length === 0 ? null : v))
    .refine(
      (v) => v === null || GIT_SHA_REGEX.test(v),
      "gitSha must be a 7 to 40 character hexadecimal commit hash",
    )
    .nullable()
    .optional(),
  overrideBreaking: z.boolean().nullable().optional(),
});

export interface PublishVersionInTxParams {
  projectId: string;
  sdl: string;
  canonicalHash: string;
  commitMessage?: string | null;
  gitSha?: string | null;
  actorUserId?: string | null;
  actorApiKeyId?: string | null;
  overrideApproved?: boolean;
  fromProposalId?: string | null;
}

export interface PublishVersionResult {
  version: SchemaVersion;
  changes: SchemaChangeRecord[];
  lintDiagnostics: NormalizedLintDiagnostic[];
}

@Injectable()
export class RegistryService {
  private readonly logger = new Logger(RegistryService.name);
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly authorizationService: AuthorizationService,
    private readonly pubSubService: PubSubService,
    private readonly webhookQueueService: WebhookQueueService,
  ) {}

    /**
   * Emits real-time GraphQL subscription and outbound webhooks for a newly
   * published schema version. Call strictly AFTER the DB transaction commits.
   */
  async emitSchemaPublishedEvents(
    result: PublishVersionResult,
    meta: {
      overrideApproved?: boolean;
      fromProposalId?: string | null;
      source?: "USER" | "API_KEY" | "PROPOSAL_MERGE";
    } = {},
  ): Promise<void> {
    const { version, changes } = result;

    try {
      await this.pubSubService.publish(
        PUBSUB_CHANNELS.schemaPublished(version.projectId),
        version,
      );
    } catch (err) {
      this.logger.warn(
        `Failed to publish schemaPublished for version ${version.id}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }

    const basePayload = {
      versionId: version.id,
      versionNumber: version.versionNumber,
      sdlHash: version.sdlHash,
      commitMessage: version.commitMessage,
      gitSha: version.gitSha,
      publishedByUserId: version.publishedByUserId,
      publishedByApiKeyId: version.publishedByApiKeyId,
      fromProposalId: meta.fromProposalId ?? null,
      overrideApproved: Boolean(meta.overrideApproved),
      source: meta.source ?? "USER",
      summary: {
        breaking: version.breakingCount,
        dangerous: version.dangerousCount,
        safe: version.safeCount,
      },
      createdAt: version.createdAt.toISOString(),
    };

    try {
      await this.webhookQueueService.dispatchEvent({
        projectId: version.projectId,
        eventType: "schema.published",
        payload: basePayload,
      });

      if (version.breakingCount > 0) {
        await this.webhookQueueService.dispatchEvent({
          projectId: version.projectId,
          eventType: "schema.breaking_detected",
          payload: {
            ...basePayload,
            breakingChanges: changes
              .filter((c) => c.criticality === "BREAKING")
              .map((c) => ({
                code: c.code,
                path: c.path,
                message: c.message,
              })),
          },
        });
      }
    } catch (err) {
      this.logger.warn(
        `Failed to dispatch schema webhooks for version ${version.id}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  async validateAndCanonicalize(
    projectFormat: Project["schemaFormat"],
    rawSdl: string,
  ): Promise<{ canonicalContent: string; sha256: string }> {
    const adapter = getAdapterOrThrow(projectFormat);
    const validation = adapter.validate(rawSdl);
    if (!validation.valid) {
      throw new DomainError(
        "SCHEMA_SYNTAX_ERROR",
        validation.errors[0]?.message ?? "Invalid schema SDL",
        { errors: validation.errors },
      );
    }
    return adapter.canonicalize(rawSdl);
  }

  async checkSchema(
    projectId: string,
    input: CheckSchemaInput,
  ): Promise<SchemaCheckResultModel> {
    assertUuid(projectId, "projectId");
    const parsed = parseWithZod(checkSchemaInputSchema, input);

    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      include: { currentVersion: true },
    });
    if (!project) {
      throw new DomainError("NOT_FOUND", "Project not found");
    }

    const adapter = getAdapterOrThrow(project.schemaFormat);
    const baseVersion = project.currentVersion;
    const validation = adapter.validate(parsed.sdl);

    if (!validation.valid) {
      return {
        passed: false,
        valid: false,
        noChanges: false,
        requiresApproval: false,
        canonicalHash: null,
        baseVersionId: baseVersion?.id ?? null,
        baseVersionNumber: baseVersion?.versionNumber ?? null,
        summary: { breaking: 0, dangerous: 0, safe: 0 },
        validationErrors: validation.errors.map((err) => ({
          message: err.message,
          line: err.line ?? null,
          column: err.column ?? null,
        })),
        lintDiagnostics: [],
        lintErrors: [],
        lintWarnings: [],
        changes: [],
      };
    }

    const canonical = await adapter.canonicalize(parsed.sdl);
    const policy = normalizeGovernancePolicy(project.governancePolicy);
    const lintDiagnostics = mapEngineLintDiagnostics(
      adapter.lint(parsed.sdl, policy.lintRules),
    );
    const lintErrors = lintDiagnostics.filter(
      (d) => d.severity === LintSeverityEnum.ERROR,
    );
    const lintWarnings = lintDiagnostics.filter(
      (d) => d.severity === LintSeverityEnum.WARNING,
    );

    const noChanges =
      baseVersion !== null && baseVersion.sdlHash === canonical.sha256;
    const rawChanges = noChanges
      ? []
      : adapter.diff(baseVersion?.sdl ?? null, parsed.sdl);
    const summary = summarizeChanges(rawChanges);
    const gate = evaluatePolicyGate(summary, policy);
    const passed = lintErrors.length === 0 && !gate.requiresApproval;

    return {
      passed,
      valid: true,
      noChanges,
      requiresApproval: gate.requiresApproval,
      canonicalHash: canonical.sha256,
      baseVersionId: baseVersion?.id ?? null,
      baseVersionNumber: baseVersion?.versionNumber ?? null,
      summary,
      validationErrors: [],
      lintDiagnostics,
      lintErrors,
      lintWarnings,
      changes: rawChanges.map((c) => ({
        criticality: mapChangeCriticality(c.criticality),
        code: c.code,
        path: c.path,
        message: c.message,
        meta: c.meta,
      })),
    };
  }

  async publishSchemaFromUser(
    actorUserId: string,
    projectId: string,
    input: PublishSchemaInput,
    loaders?: DataLoaders,
  ): Promise<SchemaVersion> {
    assertUuid(projectId, "projectId");
    const parsed = parseWithZod(publishSchemaInputSchema, {
      sdl: input.sdl,
      commitMessage: input.commitMessage ?? null,
      gitSha: input.gitSha ?? null,
      overrideBreaking: input.overrideBreaking ?? false,
    });

    const minRole = parsed.overrideBreaking ? OrgRole.ADMIN : OrgRole.MEMBER;
    const { project } = await this.authorizationService.requireProjectRole(
      actorUserId,
      projectId,
      minRole,
      loaders,
    );

    // Run CPU-bound parse/validate/canonicalize outside the DB row lock
    const canonical = await this.validateAndCanonicalize(
      project.schemaFormat,
      parsed.sdl,
    );

    const result = await this.prisma.$transaction(async (tx) =>
      this.publishVersionInTx(tx, {
        projectId: project.id,
        sdl: parsed.sdl,
        canonicalHash: canonical.sha256,
        commitMessage: parsed.commitMessage ?? null,
        gitSha: parsed.gitSha ?? null,
        actorUserId,
        overrideApproved: Boolean(parsed.overrideBreaking),
      }),
    );

    loaders?.projectById.clear(project.id);
    await this.emitSchemaPublishedEvents(result, {
      overrideApproved: Boolean(parsed.overrideBreaking),
      source: "USER",
    });
    return result.version;
  }

  async publishSchemaFromApiKey(
    apiKey: ApiKeyPrincipal,
    input: {
      sdl: string;
      commitMessage?: string | null;
      gitSha?: string | null;
    },
  ): Promise<PublishVersionResult> {
    const parsed = parseWithZod(publishSchemaInputSchema, {
      sdl: input.sdl,
      commitMessage: input.commitMessage ?? null,
      gitSha: input.gitSha ?? null,
      overrideBreaking: false,
    });

    const project = await this.prisma.project.findUnique({
      where: { id: apiKey.projectId },
    });
    if (!project) {
      throw new DomainError("NOT_FOUND", "Project not found");
    }

    const canonical = await this.validateAndCanonicalize(
      project.schemaFormat,
      parsed.sdl,
    );

    const result = await this.prisma.$transaction(async (tx) =>
      this.publishVersionInTx(tx, {
        projectId: project.id,
        sdl: parsed.sdl,
        canonicalHash: canonical.sha256,
        commitMessage: parsed.commitMessage ?? null,
        gitSha: parsed.gitSha ?? null,
        actorApiKeyId: apiKey.id,
        overrideApproved: false,
      }),
    );

    await this.emitSchemaPublishedEvents(result, {
      overrideApproved: false,
      source: "API_KEY",
    });
    return result;
  }

  /**
   * Executes the locked, transactional publish path.
   * Reused directly by ProposalsService.mergeProposal inside the same DB transaction
   * so staleness checks and version insertion are strictly serialized.
   */
  async publishVersionInTx(
    tx: Prisma.TransactionClient,
    params: PublishVersionInTxParams,
  ): Promise<PublishVersionResult> {
    await tx.$queryRaw`SELECT id FROM projects WHERE id = ${params.projectId}::uuid FOR UPDATE`;

    const project = await tx.project.findUnique({
      where: { id: params.projectId },
      include: { currentVersion: true },
    });
    if (!project) {
      throw new DomainError("NOT_FOUND", "Project not found");
    }

    const currentVersion = project.currentVersion;
    if (currentVersion && currentVersion.sdlHash === params.canonicalHash) {
      throw new DomainError(
        "NO_CHANGES_DETECTED",
        "No schema changes detected compared to the active version",
        {
          currentVersionId: currentVersion.id,
          currentVersionNumber: currentVersion.versionNumber,
          sdlHash: params.canonicalHash,
        },
      );
    }

    const adapter = getAdapterOrThrow(project.schemaFormat);
    const policy = normalizeGovernancePolicy(project.governancePolicy);
    const changes = adapter.diff(currentVersion?.sdl ?? null, params.sdl);
    const lintDiagnostics = mapEngineLintDiagnostics(
      adapter.lint(params.sdl, policy.lintRules),
    );
    const lintErrors = lintDiagnostics.filter(
      (d) => d.severity === LintSeverityEnum.ERROR,
    );

    if (lintErrors.length > 0 && !params.overrideApproved) {
      throw new DomainError(
        "BAD_USER_INPUT",
        `Schema failed ${lintErrors.length} lint error(s): ${lintErrors[0].message}`,
        {
          reason: "LINT_ERRORS",
          lintErrors,
        },
      );
    }

    const summary = summarizeChanges(changes);
    const gate = evaluatePolicyGate(summary, policy);

    if (gate.requiresApproval && !params.overrideApproved) {
      const reasonMsg =
        gate.reason === "BREAKING_CHANGE"
          ? `Detected ${summary.breaking} breaking change(s); approval is required before publishing`
          : `Detected ${summary.dangerous} dangerous change(s); approval is required by project policy`;

      throw new DomainError("BREAKING_CHANGE_REQUIRES_APPROVAL", reasonMsg, {
        reason: gate.reason,
        summary,
        changes,
      });
    }

    const nextVersionNumber = project.latestVersionNumber + 1;

    const version = await tx.schemaVersion.create({
      data: {
        projectId: project.id,
        versionNumber: nextVersionNumber,
        sdl: params.sdl,
        sdlHash: params.canonicalHash,
        commitMessage: params.commitMessage ?? null,
        gitSha: params.gitSha ?? null,
        breakingCount: summary.breaking,
        dangerousCount: summary.dangerous,
        safeCount: summary.safe,
        publishedByUserId: params.actorUserId ?? null,
        publishedByApiKeyId: params.actorApiKeyId ?? null,
      },
    });

    if (changes.length > 0) {
      await tx.schemaChange.createMany({
        data: changes.map((c) => ({
          schemaVersionId: version.id,
          proposalId: null,
          criticality: mapChangeCriticality(c.criticality),
          code: c.code,
          path: c.path,
          message: c.message,
          meta: c.meta as Prisma.InputJsonValue,
        })),
      });
    }

    await tx.project.update({
      where: { id: project.id },
      data: {
        currentVersionId: version.id,
        latestVersionNumber: nextVersionNumber,
      },
    });

    await this.auditService.record(
      {
        organizationId: project.organizationId,
        projectId: project.id,
        actorUserId: params.actorUserId ?? null,
        actorApiKeyId: params.actorApiKeyId ?? null,
        action: "schema.published",
        resourceType: "SCHEMA_VERSION",
        resourceId: version.id,
        metadata: {
          versionNumber: version.versionNumber,
          sdlHash: version.sdlHash,
          commitMessage: version.commitMessage,
          gitSha: version.gitSha,
          summary: { ...summary },
          overrideApproved: Boolean(params.overrideApproved),
          fromProposalId: params.fromProposalId ?? null,
        },
      },
      tx,
    );

    return { version, changes, lintDiagnostics };
  }

  async listVersions(
    projectId: string,
    first?: number | null,
    after?: string | null,
  ): Promise<SchemaVersionConnection> {
    assertUuid(projectId, "projectId");
    const limit = normalizePageSize(first);
    const cursorWhere = buildKeysetCursorWhere(after);

    const rows = await this.prisma.schemaVersion.findMany({
      where: {
        projectId,
        ...(cursorWhere ?? {}),
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: limit + 1,
    });

    return buildConnection(rows, limit);
  }

  async findVersionByNumber(
    projectId: string,
    versionNumber: number,
  ): Promise<SchemaVersion> {
    assertUuid(projectId, "projectId");
    if (!Number.isInteger(versionNumber) || versionNumber < 1) {
      throw new DomainError(
        "BAD_USER_INPUT",
        "versionNumber must be a positive integer",
      );
    }

    const version = await this.prisma.schemaVersion.findUnique({
      where: {
        projectId_versionNumber: { projectId, versionNumber },
      },
    });
    if (!version) {
      throw new DomainError(
        "NOT_FOUND",
        `Schema version v${versionNumber} not found`,
      );
    }
    return version;
  }

  async findVersionByIdForUser(
    userId: string,
    versionId: string,
    loaders?: DataLoaders,
  ): Promise<SchemaVersion> {
    assertUuid(versionId, "versionId");
    const version = loaders
      ? await loaders.versionById.load(versionId)
      : await this.prisma.schemaVersion.findUnique({
          where: { id: versionId },
        });
    if (!version) {
      throw new DomainError("NOT_FOUND", "Schema version not found");
    }

    await this.authorizationService.requireProjectRole(
      userId,
      version.projectId,
      OrgRole.VIEWER,
      loaders,
    );
    return version;
  }

  async getCurrentVersion(projectId: string): Promise<SchemaVersion | null> {
    assertUuid(projectId, "projectId");
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      include: { currentVersion: true },
    });
    if (!project) {
      throw new DomainError("NOT_FOUND", "Project not found");
    }
    return project.currentVersion;
  }

  async diffVersions(
    projectId: string,
    fromVersionNumber: number | null | undefined,
    toVersionNumber: number,
  ): Promise<SchemaDiffResultModel> {
    assertUuid(projectId, "projectId");
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { id: true, schemaFormat: true },
    });
    if (!project) {
      throw new DomainError("NOT_FOUND", "Project not found");
    }

    const toVersion = await this.findVersionByNumber(
      projectId,
      toVersionNumber,
    );
    const fromVersion =
      fromVersionNumber !== null && fromVersionNumber !== undefined
        ? await this.findVersionByNumber(projectId, fromVersionNumber)
        : null;

    const adapter = getAdapterOrThrow(project.schemaFormat);
    const rawChanges = adapter.diff(fromVersion?.sdl ?? null, toVersion.sdl);
    const summary = summarizeChanges(rawChanges);

    return {
      fromVersionId: fromVersion?.id ?? null,
      fromVersionNumber: fromVersion?.versionNumber ?? null,
      toVersionId: toVersion.id,
      toVersionNumber: toVersion.versionNumber,
      fromSdl: fromVersion?.sdl ?? null,
      toSdl: toVersion.sdl,
      summary,
      changes: rawChanges.map((c) => ({
        criticality: mapChangeCriticality(c.criticality),
        code: c.code,
        path: c.path,
        message: c.message,
        meta: c.meta,
      })),
    };
  }

  async introspectVersion(
    version: SchemaVersion,
    loaders?: DataLoaders,
  ): Promise<DocTree> {
    const project = loaders
      ? await loaders.projectById.load(version.projectId)
      : await this.prisma.project.findUnique({
          where: { id: version.projectId },
        });
    if (!project) {
      throw new DomainError("NOT_FOUND", "Project not found");
    }
    const adapter = getAdapterOrThrow(project.schemaFormat);
    return adapter.introspect(version.sdl);
  }
}
