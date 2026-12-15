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
import { OrgRole, SchemaVersion } from '@prisma/client';
import type { AuthUser } from '../../common/auth/auth.types';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { GraphQLJSONObject } from '../../graphql/enums';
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
  CheckSchemaInput,
  PublishSchemaInput,
  SchemaChangeModel,
  SchemaCheckResultModel,
  SchemaDiffResultModel,
  SchemaVersionConnection,
  SchemaVersionModel,
} from './registry.models';
import { RegistryService } from './registry.service';

@Resolver(() => SchemaVersionModel)
export class RegistryResolver {
  constructor(
    private readonly registryService: RegistryService,
    private readonly authorizationService: AuthorizationService,
    private readonly pubSubService: PubSubService,
  ) {}

  @UseGuards(GqlAuthGuard, OrgRoleGuard)
  @RequireOrgRole(OrgRole.VIEWER)
  @Query(() => SchemaVersionConnection)
  async schemaVersions(
    @Args('projectId', { type: () => ID }) projectId: string,
    @Args('first', { type: () => Int, nullable: true }) first?: number | null,
    @Args('after', { type: () => String, nullable: true })
    after?: string | null,
  ): Promise<SchemaVersionConnection> {
    return this.registryService.listVersions(projectId, first, after);
  }

  @UseGuards(GqlAuthGuard, OrgRoleGuard)
  @RequireOrgRole(OrgRole.VIEWER)
  @Query(() => SchemaVersionModel)
  async schemaVersion(
    @Args('projectId', { type: () => ID }) projectId: string,
    @Args('versionNumber', { type: () => Int }) versionNumber: number,
  ): Promise<SchemaVersionModel> {
    return this.registryService.findVersionByNumber(projectId, versionNumber);
  }

  @UseGuards(GqlAuthGuard)
  @Query(() => SchemaVersionModel)
  async schemaVersionById(
    @Args('versionId', { type: () => ID }) versionId: string,
    @CurrentUser() user: AuthUser,
    @Context() ctx: GqlContext,
  ): Promise<SchemaVersionModel> {
    return this.registryService.findVersionByIdForUser(
      user.id,
      versionId,
      ctx.loaders,
    );
  }

  @UseGuards(GqlAuthGuard, OrgRoleGuard)
  @RequireOrgRole(OrgRole.MEMBER)
  @Query(() => SchemaCheckResultModel)
  async checkSchema(
    @Args('projectId', { type: () => ID }) projectId: string,
    @Args('input') input: CheckSchemaInput,
  ): Promise<SchemaCheckResultModel> {
    return this.registryService.checkSchema(projectId, input);
  }

  @UseGuards(GqlAuthGuard, OrgRoleGuard)
  @RequireOrgRole(OrgRole.VIEWER)
  @Query(() => SchemaDiffResultModel)
  async diffSchemaVersions(
    @Args('projectId', { type: () => ID }) projectId: string,
    @Args('fromVersionNumber', { type: () => Int, nullable: true })
    fromVersionNumber: number | null,
    @Args('toVersionNumber', { type: () => Int }) toVersionNumber: number,
  ): Promise<SchemaDiffResultModel> {
    return this.registryService.diffVersions(
      projectId,
      fromVersionNumber,
      toVersionNumber,
    );
  }

  @UseGuards(GqlAuthGuard, OrgRoleGuard)
  @RequireOrgRole(OrgRole.MEMBER)
  @Mutation(() => SchemaVersionModel)
  async publishSchema(
    @Args('projectId', { type: () => ID }) projectId: string,
    @Args('input') input: PublishSchemaInput,
    @CurrentUser() user: AuthUser,
    @Context() ctx: GqlContext,
  ): Promise<SchemaVersionModel> {
    return this.registryService.publishSchemaFromUser(
      user.id,
      projectId,
      input,
      ctx.loaders,
    );
  }

  @Subscription(() => SchemaVersionModel, {
    resolve: (payload: SchemaVersion, _args, ctx: GqlContext) => {
      ctx.loaders.projectById.clear(payload.projectId);
      ctx.loaders.versionById.clear(payload.id);
      ctx.loaders.changesByVersionId.clear(payload.id);
      ctx.loaders.changeCountsByVersionId.clear(payload.id);
      return payload;
    },
  })
  async schemaPublished(
    @Args('projectId', { type: () => ID }) projectId: string,
    @Context() ctx: GqlContext,
  ): Promise<AsyncIterableIterator<SchemaVersion>> {
    await this.authorizationService.requireProjectSubscriptionAccess(
      ctx.user ?? ctx.req?.user,
      projectId,
    );
    return this.pubSubService.subscribe<SchemaVersion>(
      PUBSUB_CHANNELS.schemaPublished(projectId),
    );
  }

  @ResolveField(() => UserModel, { nullable: true })
  async publishedByUser(
    @Parent() version: SchemaVersionModel,
    @Context() ctx: GqlContext,
  ): Promise<UserModel | null> {
    if (!version.publishedByUserId) return null;
    return ctx.loaders.userById.load(version.publishedByUserId);
  }

  @ResolveField(() => String, { nullable: true })
  async publishedByApiKeyName(
    @Parent() version: SchemaVersionModel,
    @Context() ctx: GqlContext,
  ): Promise<string | null> {
    if (!version.publishedByApiKeyId) return null;
    const key = await ctx.loaders.apiKeyById.load(version.publishedByApiKeyId);
    return key?.name ?? null;
  }

  @ResolveField(() => [SchemaChangeModel])
  async changes(
    @Parent() version: SchemaVersionModel,
    @Context() ctx: GqlContext,
  ): Promise<SchemaChangeModel[]> {
    return ctx.loaders.changesByVersionId.load(version.id);
  }

  @ResolveField(() => ChangeSummaryModel)
  summary(@Parent() version: SchemaVersionModel): ChangeSummaryModel {
    return {
      breaking: version.breakingCount,
      dangerous: version.dangerousCount,
      safe: version.safeCount,
    };
  }

  @ResolveField(() => GraphQLJSONObject)
  async docTree(
    @Parent() version: SchemaVersion,
    @Context() ctx: GqlContext,
  ): Promise<Record<string, unknown>> {
    const tree = await this.registryService.introspectVersion(
      version,
      ctx.loaders,
    );
    return tree as unknown as Record<string, unknown>;
  }
}

@Resolver(() => ProjectModel)
export class ProjectRegistryResolver {
  constructor(private readonly registryService: RegistryService) {}

  @ResolveField(() => SchemaVersionModel, { nullable: true })
  async currentVersion(
    @Parent() project: ProjectModel,
    @Context() ctx: GqlContext,
  ): Promise<SchemaVersionModel | null> {
    if (!project.currentVersionId) return null;
    return ctx.loaders.versionById.load(project.currentVersionId);
  }

  @ResolveField(() => SchemaVersionConnection)
  async versions(
    @Parent() project: ProjectModel,
    @Args('first', { type: () => Int, nullable: true }) first?: number | null,
    @Args('after', { type: () => String, nullable: true })
    after?: string | null,
  ): Promise<SchemaVersionConnection> {
    return this.registryService.listVersions(project.id, first, after);
  }
}