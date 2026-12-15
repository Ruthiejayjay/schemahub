import { UseGuards } from '@nestjs/common';
import {
  Args,
  Context,
  ID,
  Int,
  Mutation,
  Parent,
  Query,
  ResolveField,
  Resolver,
  Subscription,
} from '@nestjs/graphql';
import { OrgRole, ProposalStatus, SchemaProposal } from '@prisma/client';
import type { AuthUser } from '../../common/auth/auth.types';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import type { GqlContext } from '../../graphql/gql-context.type';
import { PUBSUB_CHANNELS } from '../../redis/pubsub.channels';
import { PubSubService } from '../../redis/pubsub.service';
import { UserModel } from '../auth/auth.models';
import { AuthorizationService } from '../auth/authorization.service';
import { GqlAuthGuard } from '../auth/gql-auth.guard';
import { OrgRoleGuard, RequireOrgRole } from '../auth/org-role.guard';
import { ProjectModel } from '../projects/projects.models';
import {
  ChangeSummaryModel,
  LintDiagnosticModel,
  SchemaChangeModel,
  SchemaVersionModel,
} from '../registry/registry.models';
import { normalizeStoredLintDiagnostics } from '../registry/registry.util';
import {
  CreateProposalInput,
  MergeProposalInput,
  MergeProposalPayload,
  ProposalReviewModel,
  RebaseProposalInput,
  ReviewProposalInput,
  ReviewProposalPayload,
  SchemaProposalConnection,
  SchemaProposalModel,
} from './proposals.models';
import { ProposalsService } from './proposals.service';

@Resolver(() => SchemaProposalModel)
export class ProposalsResolver {
  constructor(
    private readonly proposalsService: ProposalsService,
    private readonly authorizationService: AuthorizationService,
    private readonly pubSubService: PubSubService,
  ) {}

  @UseGuards(GqlAuthGuard, OrgRoleGuard)
  @RequireOrgRole(OrgRole.VIEWER)
  @Query(() => SchemaProposalConnection)
  async proposals(
    @Args('projectId', { type: () => ID }) projectId: string,
    @Args('status', { type: () => ProposalStatus, nullable: true })
    status?: ProposalStatus | null,
    @Args('first', { type: () => Int, nullable: true }) first?: number | null,
    @Args('after', { type: () => String, nullable: true })
    after?: string | null,
  ): Promise<SchemaProposalConnection> {
    return this.proposalsService.listByProject(projectId, status, first, after);
  }

  @UseGuards(GqlAuthGuard, OrgRoleGuard)
  @RequireOrgRole(OrgRole.VIEWER)
  @Query(() => SchemaProposalModel)
  async proposal(
    @Args('projectId', { type: () => ID }) projectId: string,
    @Args('proposalNumber', { type: () => Int }) proposalNumber: number,
  ): Promise<SchemaProposalModel> {
    return this.proposalsService.findByNumber(projectId, proposalNumber);
  }

  @UseGuards(GqlAuthGuard)
  @Query(() => SchemaProposalModel)
  async proposalById(
    @Args('proposalId', { type: () => ID }) proposalId: string,
    @CurrentUser() user: AuthUser,
    @Context() ctx: GqlContext,
  ): Promise<SchemaProposalModel> {
    return this.proposalsService.findByIdForUser(
      user.id,
      proposalId,
      ctx.loaders,
    );
  }

  @UseGuards(GqlAuthGuard, OrgRoleGuard)
  @RequireOrgRole(OrgRole.MEMBER)
  @Mutation(() => SchemaProposalModel)
  async createProposal(
    @Args('projectId', { type: () => ID }) projectId: string,
    @Args('input') input: CreateProposalInput,
    @CurrentUser() user: AuthUser,
    @Context() ctx: GqlContext,
  ): Promise<SchemaProposalModel> {
    return this.proposalsService.create(user.id, projectId, input, ctx.loaders);
  }

  @UseGuards(GqlAuthGuard)
  @Mutation(() => ReviewProposalPayload)
  async reviewProposal(
    @Args('proposalId', { type: () => ID }) proposalId: string,
    @Args('input') input: ReviewProposalInput,
    @CurrentUser() user: AuthUser,
    @Context() ctx: GqlContext,
  ): Promise<ReviewProposalPayload> {
    return this.proposalsService.review(
      user.id,
      proposalId,
      input,
      ctx.loaders,
    );
  }

  @UseGuards(GqlAuthGuard)
  @Mutation(() => SchemaProposalModel)
  async rebaseProposal(
    @Args('proposalId', { type: () => ID }) proposalId: string,
    @CurrentUser() user: AuthUser,
    @Context() ctx: GqlContext,
    @Args('input', { type: () => RebaseProposalInput, nullable: true })
    input?: RebaseProposalInput | null,
  ): Promise<SchemaProposalModel> {
    return this.proposalsService.rebase(
      user.id,
      proposalId,
      input,
      ctx.loaders,
    );
  }

  @UseGuards(GqlAuthGuard)
  @Mutation(() => MergeProposalPayload)
  async mergeProposal(
    @Args('proposalId', { type: () => ID }) proposalId: string,
    @CurrentUser() user: AuthUser,
    @Context() ctx: GqlContext,
    @Args('input', { type: () => MergeProposalInput, nullable: true })
    input?: MergeProposalInput | null,
  ): Promise<MergeProposalPayload> {
    return this.proposalsService.merge(user.id, proposalId, input, ctx.loaders);
  }

  @UseGuards(GqlAuthGuard)
  @Mutation(() => SchemaProposalModel)
  async closeProposal(
    @Args('proposalId', { type: () => ID }) proposalId: string,
    @CurrentUser() user: AuthUser,
    @Context() ctx: GqlContext,
  ): Promise<SchemaProposalModel> {
    return this.proposalsService.close(user.id, proposalId, ctx.loaders);
  }

  @Subscription(() => SchemaProposalModel, {
    resolve: (payload: SchemaProposal, _args, ctx: GqlContext) => {
      ctx.loaders.projectById.clear(payload.projectId);
      ctx.loaders.proposalById.clear(payload.id);
      ctx.loaders.changesByProposalId.clear(payload.id);
      ctx.loaders.reviewsByProposalId.clear(payload.id);
      return payload;
    },
  })
  async proposalUpdated(
    @Args('projectId', { type: () => ID }) projectId: string,
    @Context() ctx: GqlContext,
  ): Promise<AsyncIterableIterator<SchemaProposal>> {
    await this.authorizationService.requireProjectSubscriptionAccess(
      ctx.user ?? ctx.req?.user,
      projectId,
    );
    return this.pubSubService.subscribe<SchemaProposal>(
      PUBSUB_CHANNELS.proposalUpdated(projectId),
    );
  }

  @ResolveField(() => UserModel, { nullable: true })
  async author(
    @Parent() proposal: SchemaProposalModel,
    @Context() ctx: GqlContext,
  ): Promise<UserModel | null> {
    if (!proposal.authorId) return null;
    return ctx.loaders.userById.load(proposal.authorId);
  }

  @ResolveField(() => SchemaVersionModel, { nullable: true })
  async baseVersion(
    @Parent() proposal: SchemaProposalModel,
    @Context() ctx: GqlContext,
  ): Promise<SchemaVersionModel | null> {
    if (!proposal.baseVersionId) return null;
    return ctx.loaders.versionById.load(proposal.baseVersionId);
  }

  @ResolveField(() => SchemaVersionModel, { nullable: true })
  async mergedVersion(
    @Parent() proposal: SchemaProposalModel,
    @Context() ctx: GqlContext,
  ): Promise<SchemaVersionModel | null> {
    if (!proposal.mergedVersionId) return null;
    return ctx.loaders.versionById.load(proposal.mergedVersionId);
  }

  @ResolveField(() => [SchemaChangeModel])
  async changes(
    @Parent() proposal: SchemaProposalModel,
    @Context() ctx: GqlContext,
  ): Promise<SchemaChangeModel[]> {
    return ctx.loaders.changesByProposalId.load(proposal.id);
  }

  @ResolveField(() => [ProposalReviewModel])
  async reviews(
    @Parent() proposal: SchemaProposalModel,
    @Context() ctx: GqlContext,
  ): Promise<ProposalReviewModel[]> {
    return ctx.loaders.reviewsByProposalId.load(proposal.id);
  }

  @ResolveField(() => ChangeSummaryModel)
  summary(@Parent() proposal: SchemaProposalModel): ChangeSummaryModel {
    return {
      breaking: proposal.breakingCount,
      dangerous: proposal.dangerousCount,
      safe: proposal.safeCount,
    };
  }

  @ResolveField(() => [LintDiagnosticModel])
  lintDiagnostics(
    @Parent() proposal: SchemaProposal,
  ): LintDiagnosticModel[] {
    return normalizeStoredLintDiagnostics(proposal.lintDiagnostics);
  }

  @ResolveField(() => Boolean)
  async isStale(
    @Parent() proposal: SchemaProposalModel,
    @Context() ctx: GqlContext,
  ): Promise<boolean> {
    if (
      proposal.status !== ProposalStatus.OPEN &&
      proposal.status !== ProposalStatus.APPROVED
    ) {
      return false;
    }
    const project = await ctx.loaders.projectById.load(proposal.projectId);
    if (!project) return false;
    return project.currentVersionId !== proposal.baseVersionId;
  }
}

@Resolver(() => ProposalReviewModel)
export class ProposalReviewsResolver {
  @ResolveField(() => UserModel, { nullable: true })
  async reviewer(
    @Parent() review: ProposalReviewModel,
    @Context() ctx: GqlContext,
  ): Promise<UserModel | null> {
    if (!review.reviewerId) return null;
    return ctx.loaders.userById.load(review.reviewerId);
  }
}

@Resolver(() => ProjectModel)
export class ProjectProposalsResolver {
  constructor(private readonly proposalsService: ProposalsService) {}

  @ResolveField(() => SchemaProposalConnection)
  async proposals(
    @Parent() project: ProjectModel,
    @Args('status', { type: () => ProposalStatus, nullable: true })
    status?: ProposalStatus | null,
    @Args('first', { type: () => Int, nullable: true }) first?: number | null,
    @Args('after', { type: () => String, nullable: true })
    after?: string | null,
  ): Promise<SchemaProposalConnection> {
    return this.proposalsService.listByProject(
      project.id,
      status,
      first,
      after,
    );
  }
}