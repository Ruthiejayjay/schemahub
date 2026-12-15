import { Injectable, Logger } from '@nestjs/common';
import {
  OrgRole,
  Prisma,
  ProposalReview,
  ProposalStatus,
  ReviewDecision,
  SchemaProposal,
  SchemaVersion,
} from '@prisma/client';
import { z } from 'zod';
import { hasRequiredOrgRole } from '../../common/auth/auth.types';
import { DomainError } from '../../common/errors/domain.error';
import {
  buildConnection,
  buildKeysetCursorWhere,
  normalizePageSize,
} from '../../common/pagination/cursor.util';
import { assertUuid, parseWithZod } from '../../common/validation/zod.util';
import type { DataLoaders } from '../../graphql/dataloaders.factory';
import { PrismaService } from '../../prisma/prisma.service';
import { PUBSUB_CHANNELS } from '../../redis/pubsub.channels';
import { PubSubService } from '../../redis/pubsub.service';
import { AuditService } from '../audit/audit.service';
import { AuthorizationService } from '../auth/authorization.service';
import { normalizeGovernancePolicy } from '../projects/governance-policy.util';
import { RegistryService } from '../registry/registry.service';
import type { WebhookEventType } from '../webhooks/webhook-events';
import { WebhookQueueService } from '../webhooks/webhook-queue.service';
import {
  evaluatePolicyGate,
  getAdapterOrThrow,
  GIT_SHA_REGEX,
  mapChangeCriticality,
  mapEngineLintDiagnostics,
  MAX_SDL_BYTES,
  type NormalizedLintDiagnostic,
  summarizeChanges,
} from '../registry/registry.util';
import type { SchemaChangeRecord } from '@schemahub/schema-engine';
import {
  CreateProposalInput,
  MergeProposalInput,
  RebaseProposalInput,
  ReviewProposalInput,
  SchemaProposalConnection,
} from './proposals.models';

const ACTIVE_PROPOSAL_STATUSES = new Set<ProposalStatus>([
  ProposalStatus.OPEN,
  ProposalStatus.APPROVED,
]);

const sdlSchema = z
  .string()
  .refine((val) => val.trim().length > 0, 'Candidate SDL must not be empty')
  .refine(
    (val) => Buffer.byteLength(val, 'utf8') <= MAX_SDL_BYTES,
    `Candidate SDL must not exceed ${MAX_SDL_BYTES / (1024 * 1024)} MB`,
  );

const createProposalSchema = z.object({
  title: z
    .string()
    .trim()
    .min(3, 'Proposal title must be at least 3 characters')
    .max(200, 'Proposal title must be 200 characters or fewer'),
  description: z
    .string()
    .trim()
    .max(5000, 'Description must be 5000 characters or fewer')
    .transform((v) => (v.length === 0 ? null : v))
    .nullable()
    .optional(),
  candidateSdl: sdlSchema,
});

const reviewProposalSchema = z
  .object({
    decision: z.nativeEnum(ReviewDecision),
    body: z
      .string()
      .trim()
      .max(5000, 'Review comment must be 5000 characters or fewer')
      .transform((v) => (v.length === 0 ? null : v))
      .nullable()
      .optional(),
  })
  .refine(
    (data) =>
      data.decision !== ReviewDecision.COMMENTED ||
      (typeof data.body === 'string' && data.body.length > 0),
    {
      message: 'A comment body is required when decision is COMMENTED',
      path: ['body'],
    },
  );

const rebaseProposalSchema = z.object({
  candidateSdl: sdlSchema.nullable().optional(),
});

const mergeProposalSchema = z.object({
  comment: z
    .string()
    .trim()
    .max(5000, 'Comment must be 5000 characters or fewer')
    .transform((v) => (v.length === 0 ? null : v))
    .nullable()
    .optional(),
  commitMessage: z
    .string()
    .trim()
    .max(500, 'Commit message must be 500 characters or fewer')
    .transform((v) => (v.length === 0 ? null : v))
    .nullable()
    .optional(),
  gitSha: z
    .string()
    .trim()
    .transform((v) => (v.length === 0 ? null : v))
    .refine(
      (v) => v === null || GIT_SHA_REGEX.test(v),
      'gitSha must be a 7 to 40 character hexadecimal commit hash',
    )
    .nullable()
    .optional(),
});

function reviewAuditAction(decision: ReviewDecision): string {
  switch (decision) {
    case ReviewDecision.APPROVED:
      return 'proposal.approved';
    case ReviewDecision.REJECTED:
      return 'proposal.rejected';
    case ReviewDecision.CHANGES_REQUESTED:
      return 'proposal.changes_requested';
    default:
      return 'proposal.commented';
  }
}

function toLintDiagnosticsJson(
  diagnostics: readonly NormalizedLintDiagnostic[],
): Prisma.InputJsonValue {
  return diagnostics.map((d) => ({
    rule: d.rule,
    severity: d.severity,
    message: d.message,
    line: d.line,
    column: d.column,
    endLine: d.endLine ?? null,
    endColumn: d.endColumn ?? null,
  }));
}

function toProposalChangeRows(
  proposalId: string,
  changes: readonly SchemaChangeRecord[],
): Prisma.SchemaChangeCreateManyInput[] {
  return changes.map((c) => ({
    schemaVersionId: null,
    proposalId,
    criticality: mapChangeCriticality(c.criticality),
    code: c.code,
    path: c.path,
    message: c.message,
    meta: c.meta as Prisma.InputJsonValue,
  }));
}

@Injectable()
export class ProposalsService {
  private readonly logger = new Logger(ProposalsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly authorizationService: AuthorizationService,
    private readonly registryService: RegistryService,
    private readonly pubSubService: PubSubService,
    private readonly webhookQueueService: WebhookQueueService,
  ) {}

  private async emitProposalEvents(
    proposal: SchemaProposal,
    webhookEvent: WebhookEventType,
    extraPayload: Record<string, unknown> = {},
    breakingChanges?: SchemaChangeRecord[],
  ): Promise<void> {
    try {
      await this.pubSubService.publish(
        PUBSUB_CHANNELS.proposalUpdated(proposal.projectId),
        proposal,
      );
    } catch (err) {
      this.logger.warn(
        `Failed to publish proposalUpdated for proposal ${proposal.id}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }

    const basePayload = {
      proposalId: proposal.id,
      proposalNumber: proposal.proposalNumber,
      title: proposal.title,
      status: proposal.status,
      authorId: proposal.authorId,
      baseVersionId: proposal.baseVersionId,
      mergedVersionId: proposal.mergedVersionId,
      summary: {
        breaking: proposal.breakingCount,
        dangerous: proposal.dangerousCount,
        safe: proposal.safeCount,
      },
      ...extraPayload,
    };

    try {
      await this.webhookQueueService.dispatchEvent({
        projectId: proposal.projectId,
        eventType: webhookEvent,
        payload: basePayload,
      });

      if (
        webhookEvent === 'proposal.opened' &&
        proposal.breakingCount > 0 &&
        breakingChanges
      ) {
        await this.webhookQueueService.dispatchEvent({
          projectId: proposal.projectId,
          eventType: 'schema.breaking_detected',
          payload: {
            ...basePayload,
            source: 'PROPOSAL_OPENED',
            breakingChanges: breakingChanges
              .filter((c) => c.criticality === 'BREAKING')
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
        `Failed to dispatch ${webhookEvent} webhook for proposal ${proposal.id}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  async listByProject(
    projectId: string,
    status?: ProposalStatus | null,
    first?: number | null,
    after?: string | null,
  ): Promise<SchemaProposalConnection> {
    assertUuid(projectId, 'projectId');
    const limit = normalizePageSize(first);
    const cursorWhere = buildKeysetCursorWhere(after);

    const rows = await this.prisma.schemaProposal.findMany({
      where: {
        projectId,
        ...(status ? { status } : {}),
        ...(cursorWhere ?? {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });

    return buildConnection(rows, limit);
  }

  async findByNumber(
    projectId: string,
    proposalNumber: number,
  ): Promise<SchemaProposal> {
    assertUuid(projectId, 'projectId');
    if (!Number.isInteger(proposalNumber) || proposalNumber < 1) {
      throw new DomainError(
        'BAD_USER_INPUT',
        'proposalNumber must be a positive integer',
      );
    }

    const proposal = await this.prisma.schemaProposal.findUnique({
      where: {
        projectId_proposalNumber: { projectId, proposalNumber },
      },
    });
    if (!proposal) {
      throw new DomainError(
        'NOT_FOUND',
        `Proposal #${proposalNumber} not found`,
      );
    }
    return proposal;
  }

  async findByIdForUser(
    userId: string,
    proposalId: string,
    loaders?: DataLoaders,
  ): Promise<SchemaProposal> {
    assertUuid(proposalId, 'proposalId');
    const proposal = loaders
      ? await loaders.proposalById.load(proposalId)
      : await this.prisma.schemaProposal.findUnique({
          where: { id: proposalId },
        });
    if (!proposal) {
      throw new DomainError('NOT_FOUND', 'Schema proposal not found');
    }

    await this.authorizationService.requireProjectRole(
      userId,
      proposal.projectId,
      OrgRole.VIEWER,
      loaders,
    );
    return proposal;
  }

  async create(
    actorUserId: string,
    projectId: string,
    input: CreateProposalInput,
    loaders?: DataLoaders,
  ): Promise<SchemaProposal> {
    assertUuid(projectId, 'projectId');
    const parsed = parseWithZod(createProposalSchema, {
      title: input.title,
      description: input.description ?? null,
      candidateSdl: input.candidateSdl,
    });

    const { project: preProject } =
      await this.authorizationService.requireProjectRole(
        actorUserId,
        projectId,
        OrgRole.MEMBER,
        loaders,
      );

    // Parse, validate, and canonicalize outside the DB row lock
    const canonical = await this.registryService.validateAndCanonicalize(
      preProject.schemaFormat,
      parsed.candidateSdl,
    );

    const { proposal, changes } = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM projects WHERE id = ${projectId}::uuid FOR UPDATE`;

      const project = await tx.project.findUnique({
        where: { id: projectId },
        include: { currentVersion: true },
      });
      if (!project) {
        throw new DomainError('NOT_FOUND', 'Project not found');
      }

      const currentVersion = project.currentVersion;
      if (currentVersion && currentVersion.sdlHash === canonical.sha256) {
        throw new DomainError(
          'NO_CHANGES_DETECTED',
          'Proposed schema is identical to the current active version',
          {
            currentVersionId: currentVersion.id,
            currentVersionNumber: currentVersion.versionNumber,
            sdlHash: canonical.sha256,
          },
        );
      }

      const adapter = getAdapterOrThrow(project.schemaFormat);
      const policy = normalizeGovernancePolicy(project.governancePolicy);
      const changes = adapter.diff(
        currentVersion?.sdl ?? null,
        parsed.candidateSdl,
      );
      const lintDiagnostics = mapEngineLintDiagnostics(
        adapter.lint(parsed.candidateSdl, policy.lintRules),
      );
      const summary = summarizeChanges(changes);

      const latestProposal = await tx.schemaProposal.findFirst({
        where: { projectId: project.id },
        orderBy: { proposalNumber: 'desc' },
        select: { proposalNumber: true },
      });
      const proposalNumber = (latestProposal?.proposalNumber ?? 0) + 1;

      const lintDiagnosticsJson = toLintDiagnosticsJson(lintDiagnostics);

      const proposal = await tx.schemaProposal.create({
        data: {
          projectId: project.id,
          proposalNumber,
          title: parsed.title,
          description: parsed.description ?? null,
          status: ProposalStatus.OPEN,
          baseVersionId: project.currentVersionId,
          candidateSdl: parsed.candidateSdl,
          candidateSdlHash: canonical.sha256,
          breakingCount: summary.breaking,
          dangerousCount: summary.dangerous,
          safeCount: summary.safe,
          lintDiagnostics: lintDiagnosticsJson,
          authorId: actorUserId,
        },
      });

      if (changes.length > 0) {
        await tx.schemaChange.createMany({
          data: toProposalChangeRows(proposal.id, changes),
        });
      }

      await this.auditService.record(
        {
          organizationId: project.organizationId,
          projectId: project.id,
          actorUserId,
          action: 'proposal.opened',
          resourceType: 'PROPOSAL',
          resourceId: proposal.id,
          metadata: {
            proposalNumber: proposal.proposalNumber,
            title: proposal.title,
            baseVersionId: proposal.baseVersionId,
            summary: { ...summary },
          },
        },
        tx,
      );

      return { proposal, changes };
    });

    await this.emitProposalEvents(proposal, 'proposal.opened', {}, changes);
    return proposal;
  }

  async review(
    actorUserId: string,
    proposalId: string,
    input: ReviewProposalInput,
    loaders?: DataLoaders,
  ): Promise<{ proposal: SchemaProposal; review: ProposalReview }> {
    assertUuid(proposalId, 'proposalId');
    const parsed = parseWithZod(reviewProposalSchema, {
      decision: input.decision,
      body: input.body ?? null,
    });

    const existing = await this.prisma.schemaProposal.findUnique({
      where: { id: proposalId },
    });
    if (!existing) {
      throw new DomainError('NOT_FOUND', 'Schema proposal not found');
    }

    const requiredRole =
      parsed.decision === ReviewDecision.COMMENTED
        ? OrgRole.MEMBER
        : OrgRole.ADMIN;

    const { project: preProject } =
      await this.authorizationService.requireProjectRole(
        actorUserId,
        existing.projectId,
        requiredRole,
        loaders,
      );

    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM projects WHERE id = ${preProject.id}::uuid FOR UPDATE`;

      const [project, locked] = await Promise.all([
        tx.project.findUnique({
          where: { id: preProject.id },
          select: {
            id: true,
            organizationId: true,
            currentVersionId: true,
            latestVersionNumber: true,
          },
        }),
        tx.schemaProposal.findUnique({
          where: { id: proposalId },
        }),
      ]);
      if (!project) {
        throw new DomainError('NOT_FOUND', 'Project not found');
      }
      if (!locked) {
        throw new DomainError('NOT_FOUND', 'Schema proposal not found');
      }

      if (
        parsed.decision !== ReviewDecision.COMMENTED &&
        !ACTIVE_PROPOSAL_STATUSES.has(locked.status)
      ) {
        throw new DomainError(
          'CONFLICT',
          `Cannot submit ${parsed.decision} review on a ${locked.status} proposal`,
        );
      }

      if (
        parsed.decision === ReviewDecision.APPROVED &&
        project.currentVersionId !== locked.baseVersionId
      ) {
        throw new DomainError(
          'PROPOSAL_STALE',
          'Cannot approve a stale proposal; rebase against the latest version first',
          {
            proposalId: locked.id,
            proposalBaseVersionId: locked.baseVersionId,
            projectCurrentVersionId: project.currentVersionId,
            projectLatestVersionNumber: project.latestVersionNumber,
          },
        );
      }

      const review = await tx.proposalReview.create({
        data: {
          proposalId: locked.id,
          reviewerId: actorUserId,
          decision: parsed.decision,
          body: parsed.body ?? null,
        },
      });

      let updatedProposal = locked;
      if (parsed.decision === ReviewDecision.APPROVED) {
        updatedProposal = await tx.schemaProposal.update({
          where: { id: locked.id },
          data: { status: ProposalStatus.APPROVED },
        });
      } else if (parsed.decision === ReviewDecision.CHANGES_REQUESTED) {
        updatedProposal = await tx.schemaProposal.update({
          where: { id: locked.id },
          data: { status: ProposalStatus.OPEN },
        });
      } else if (parsed.decision === ReviewDecision.REJECTED) {
        updatedProposal = await tx.schemaProposal.update({
          where: { id: locked.id },
          data: {
            status: ProposalStatus.REJECTED,
            closedAt: new Date(),
          },
        });
      }

      await this.auditService.record(
        {
          organizationId: project.organizationId,
          projectId: project.id,
          actorUserId,
          action: reviewAuditAction(parsed.decision),
          resourceType: 'PROPOSAL',
          resourceId: locked.id,
          metadata: {
            proposalNumber: locked.proposalNumber,
            reviewId: review.id,
            decision: parsed.decision,
            previousStatus: locked.status,
            newStatus: updatedProposal.status,
          },
        },
        tx,
      );

      return { proposal: updatedProposal, review };
    });

    loaders?.projectById.clear(preProject.id);
    loaders?.proposalById.clear(proposalId);
    loaders?.reviewsByProposalId.clear(proposalId);

    const webhookEvent: WebhookEventType =
      parsed.decision === ReviewDecision.REJECTED
        ? 'proposal.rejected'
        : 'proposal.updated';

    await this.emitProposalEvents(result.proposal, webhookEvent, {
      reviewId: result.review.id,
      decision: parsed.decision,
      reviewerId: actorUserId,
    });
    return result;
  }

  async rebase(
    actorUserId: string,
    proposalId: string,
    input?: RebaseProposalInput | null,
    loaders?: DataLoaders,
  ): Promise<SchemaProposal> {
    assertUuid(proposalId, 'proposalId');
    const parsed = parseWithZod(rebaseProposalSchema, {
      candidateSdl: input?.candidateSdl ?? null,
    });

    const existing = await this.prisma.schemaProposal.findUnique({
      where: { id: proposalId },
    });
    if (!existing) {
      throw new DomainError('NOT_FOUND', 'Schema proposal not found');
    }

    const { project: preProject, role } =
      await this.authorizationService.requireProjectRole(
        actorUserId,
        existing.projectId,
        OrgRole.MEMBER,
        loaders,
      );

    if (
      existing.authorId !== actorUserId &&
      !hasRequiredOrgRole(role, OrgRole.ADMIN)
    ) {
      throw new DomainError(
        'FORBIDDEN',
        'Only the proposal author or an ADMIN/OWNER can rebase this proposal',
      );
    }

    const effectiveSdl = parsed.candidateSdl ?? existing.candidateSdl;
    const canonical = await this.registryService.validateAndCanonicalize(
      preProject.schemaFormat,
      effectiveSdl,
    );

    const updatedProposal = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM projects WHERE id = ${preProject.id}::uuid FOR UPDATE`;

      const [project, locked] = await Promise.all([
        tx.project.findUnique({
          where: { id: preProject.id },
          include: { currentVersion: true },
        }),
        tx.schemaProposal.findUnique({
          where: { id: proposalId },
        }),
      ]);

      if (!project) {
        throw new DomainError('NOT_FOUND', 'Project not found');
      }
      if (!locked) {
        throw new DomainError('NOT_FOUND', 'Schema proposal not found');
      }
      if (!ACTIVE_PROPOSAL_STATUSES.has(locked.status)) {
        throw new DomainError(
          'CONFLICT',
          `Cannot rebase a ${locked.status} proposal`,
        );
      }

      const currentVersion = project.currentVersion;
      if (currentVersion && currentVersion.sdlHash === canonical.sha256) {
        throw new DomainError(
          'NO_CHANGES_DETECTED',
          'Candidate schema is now identical to the active version',
          {
            currentVersionId: currentVersion.id,
            currentVersionNumber: currentVersion.versionNumber,
          },
        );
      }

      const adapter = getAdapterOrThrow(project.schemaFormat);
      const policy = normalizeGovernancePolicy(project.governancePolicy);
      const changes = adapter.diff(currentVersion?.sdl ?? null, effectiveSdl);
      const lintDiagnostics = mapEngineLintDiagnostics(
        adapter.lint(effectiveSdl, policy.lintRules),
      );
      const summary = summarizeChanges(changes);

      const headChanged = locked.baseVersionId !== project.currentVersionId;
      const sdlChanged = locked.candidateSdlHash !== canonical.sha256;
      const statusResetToOpen =
        locked.status === ProposalStatus.APPROVED &&
        (headChanged || sdlChanged);
      const nextStatus = statusResetToOpen
        ? ProposalStatus.OPEN
        : locked.status;

      const lintDiagnosticsJson = toLintDiagnosticsJson(lintDiagnostics);

      await tx.schemaChange.deleteMany({
        where: { proposalId: locked.id },
      });

      if (changes.length > 0) {
        await tx.schemaChange.createMany({
          data: toProposalChangeRows(locked.id, changes),
        });
      }

      const updated = await tx.schemaProposal.update({
        where: { id: locked.id },
        data: {
          baseVersionId: project.currentVersionId,
          candidateSdl: effectiveSdl,
          candidateSdlHash: canonical.sha256,
          breakingCount: summary.breaking,
          dangerousCount: summary.dangerous,
          safeCount: summary.safe,
          lintDiagnostics: lintDiagnosticsJson,
          status: nextStatus,
        },
      });

      await this.auditService.record(
        {
          organizationId: project.organizationId,
          projectId: project.id,
          actorUserId,
          action: 'proposal.rebased',
          resourceType: 'PROPOSAL',
          resourceId: updated.id,
          metadata: {
            proposalNumber: updated.proposalNumber,
            previousBaseVersionId: locked.baseVersionId,
            newBaseVersionId: updated.baseVersionId,
            statusResetToOpen,
            summary: { ...summary },
          },
        },
        tx,
      );

      return updated;
    });

    loaders?.projectById.clear(preProject.id);
    loaders?.proposalById.clear(proposalId);
    loaders?.changesByProposalId.clear(proposalId);

    await this.emitProposalEvents(updatedProposal, 'proposal.updated', {
      action: 'rebased',
      actorUserId,
    });
    return updatedProposal;
  }

  async merge(
    actorUserId: string,
    proposalId: string,
    input?: MergeProposalInput | null,
    loaders?: DataLoaders,
  ): Promise<{ proposal: SchemaProposal; version: SchemaVersion }> {
    assertUuid(proposalId, 'proposalId');
    const parsed = parseWithZod(mergeProposalSchema, {
      comment: input?.comment ?? null,
      commitMessage: input?.commitMessage ?? null,
      gitSha: input?.gitSha ?? null,
    });

    const existing = await this.prisma.schemaProposal.findUnique({
      where: { id: proposalId },
    });
    if (!existing) {
      throw new DomainError('NOT_FOUND', 'Schema proposal not found');
    }

    const { project: preProject, role } =
      await this.authorizationService.requireProjectRole(
        actorUserId,
        existing.projectId,
        OrgRole.MEMBER,
        loaders,
      );

    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM projects WHERE id = ${preProject.id}::uuid FOR UPDATE`;

      const [project, locked] = await Promise.all([
        tx.project.findUnique({
          where: { id: preProject.id },
        }),
        tx.schemaProposal.findUnique({
          where: { id: proposalId },
        }),
      ]);

      if (!project) {
        throw new DomainError('NOT_FOUND', 'Project not found');
      }
      if (!locked) {
        throw new DomainError('NOT_FOUND', 'Schema proposal not found');
      }
      if (!ACTIVE_PROPOSAL_STATUSES.has(locked.status)) {
        throw new DomainError(
          'CONFLICT',
          `Proposal #${locked.proposalNumber} is already ${locked.status}`,
        );
      }

      if (project.currentVersionId !== locked.baseVersionId) {
        throw new DomainError(
          'PROPOSAL_STALE',
          'Project head has advanced since this proposal was opened or last rebased. Rebase and re-check against the latest version before publishing.',
          {
            proposalId: locked.id,
            proposalBaseVersionId: locked.baseVersionId,
            projectCurrentVersionId: project.currentVersionId,
            projectLatestVersionNumber: project.latestVersionNumber,
          },
        );
      }

      const policy = normalizeGovernancePolicy(project.governancePolicy);
      const summary = {
        breaking: locked.breakingCount,
        dangerous: locked.dangerousCount,
        safe: locked.safeCount,
      };
      const gate = evaluatePolicyGate(summary, policy);
      const isAdminOrOwner = hasRequiredOrgRole(role, OrgRole.ADMIN);

      if (
        gate.requiresApproval &&
        locked.status !== ProposalStatus.APPROVED &&
        !isAdminOrOwner
      ) {
        throw new DomainError(
          'FORBIDDEN',
          'This proposal requires ADMIN or OWNER approval before publishing',
          { reason: gate.reason, summary },
        );
      }

      if (
        locked.status === ProposalStatus.OPEN &&
        isAdminOrOwner &&
        (gate.requiresApproval || parsed.comment)
      ) {
        await tx.proposalReview.create({
          data: {
            proposalId: locked.id,
            reviewerId: actorUserId,
            decision: ReviewDecision.APPROVED,
            body: parsed.comment ?? null,
          },
        });
      }

      const published = await this.registryService.publishVersionInTx(tx, {
        projectId: project.id,
        sdl: locked.candidateSdl,
        canonicalHash: locked.candidateSdlHash,
        commitMessage:
          parsed.commitMessage ??
          `Merge proposal #${locked.proposalNumber}: ${locked.title}`,
        gitSha: parsed.gitSha ?? null,
        actorUserId,
        overrideApproved: true,
        fromProposalId: locked.id,
      });

      const mergedProposal = await tx.schemaProposal.update({
        where: { id: locked.id },
        data: {
          status: ProposalStatus.MERGED,
          mergedVersionId: published.version.id,
          mergedAt: new Date(),
        },
      });

      await this.auditService.record(
        {
          organizationId: project.organizationId,
          projectId: project.id,
          actorUserId,
          action: 'proposal.merged',
          resourceType: 'PROPOSAL',
          resourceId: mergedProposal.id,
          metadata: {
            proposalNumber: mergedProposal.proposalNumber,
            mergedVersionId: published.version.id,
            versionNumber: published.version.versionNumber,
            overrideJustification: parsed.comment ?? null,
          },
        },
        tx,
      );

      return {
        proposal: mergedProposal,
        published,
      };
    });

    loaders?.projectById.clear(preProject.id);
    loaders?.proposalById.clear(proposalId);
    loaders?.reviewsByProposalId.clear(proposalId);

    await this.emitProposalEvents(result.proposal, 'proposal.merged', {
      mergedByUserId: actorUserId,
      versionNumber: result.published.version.versionNumber,
    });
    await this.registryService.emitSchemaPublishedEvents(result.published, {
      overrideApproved: true,
      fromProposalId: result.proposal.id,
      source: 'PROPOSAL_MERGE',
    });

    return {
      proposal: result.proposal,
      version: result.published.version,
    };
  }

  async close(
    actorUserId: string,
    proposalId: string,
    loaders?: DataLoaders,
  ): Promise<SchemaProposal> {
    assertUuid(proposalId, 'proposalId');
    const existing = await this.prisma.schemaProposal.findUnique({
      where: { id: proposalId },
    });
    if (!existing) {
      throw new DomainError('NOT_FOUND', 'Schema proposal not found');
    }

    const { project, role } =
      await this.authorizationService.requireProjectRole(
        actorUserId,
        existing.projectId,
        OrgRole.MEMBER,
        loaders,
      );

    if (
      existing.authorId !== actorUserId &&
      !hasRequiredOrgRole(role, OrgRole.ADMIN)
    ) {
      throw new DomainError(
        'FORBIDDEN',
        'Only the proposal author or an ADMIN/OWNER can close this proposal',
      );
    }

    const closedProposal = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM projects WHERE id = ${project.id}::uuid FOR UPDATE`;

      const locked = await tx.schemaProposal.findUnique({
        where: { id: proposalId },
      });
      if (!locked) {
        throw new DomainError('NOT_FOUND', 'Schema proposal not found');
      }
      if (!ACTIVE_PROPOSAL_STATUSES.has(locked.status)) {
        throw new DomainError(
          'CONFLICT',
          `Proposal #${locked.proposalNumber} is already ${locked.status}`,
        );
      }

      const closed = await tx.schemaProposal.update({
        where: { id: locked.id },
        data: {
          status: ProposalStatus.CLOSED,
          closedAt: new Date(),
        },
      });

      await this.auditService.record(
        {
          organizationId: project.organizationId,
          projectId: project.id,
          actorUserId,
          action: 'proposal.closed',
          resourceType: 'PROPOSAL',
          resourceId: closed.id,
          metadata: {
            proposalNumber: closed.proposalNumber,
            previousStatus: locked.status,
          },
        },
        tx,
      );

      return closed;
    });

    loaders?.projectById.clear(project.id);
    loaders?.proposalById.clear(proposalId);

    await this.emitProposalEvents(closedProposal, 'proposal.updated', {
      action: 'closed',
      closedByUserId: actorUserId,
    });
    return closedProposal;
  }
}