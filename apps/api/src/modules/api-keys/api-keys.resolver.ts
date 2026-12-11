import { UseGuards } from '@nestjs/common';
import {
  Args,
  Context,
  ID,
  Mutation,
  Parent,
  Query,
  ResolveField,
  Resolver,
} from '@nestjs/graphql';
import { ApiKey, OrgRole } from '@prisma/client';
import type { AuthUser } from '../../common/auth/auth.types';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { DomainError } from '../../common/errors/domain.error';
import { ApiKeyScopeEnum } from '../../graphql/enums';
import type { GqlContext } from '../../graphql/gql-context.type';
import { UserModel } from '../auth/auth.models';
import { AuthorizationService } from '../auth/authorization.service';
import { GqlAuthGuard } from '../auth/gql-auth.guard';
import { OrgRoleGuard, RequireOrgRole } from '../auth/org-role.guard';
import { ProjectModel } from '../projects/projects.models';
import {
  ApiKeyModel,
  CreateApiKeyInput,
  CreateApiKeyPayload,
} from './api-keys.models';
import { ApiKeysService, normalizeApiKeyScopes } from './api-keys.service';

@Resolver(() => ApiKeyModel)
export class ApiKeysResolver {
  constructor(private readonly apiKeysService: ApiKeysService) {}

  @UseGuards(GqlAuthGuard, OrgRoleGuard)
  @RequireOrgRole(OrgRole.ADMIN)
  @Query(() => [ApiKeyModel])
  async projectApiKeys(
    @Args('projectId', { type: () => ID }) projectId: string,
    @Args('includeRevoked', { type: () => Boolean, nullable: true })
    includeRevoked?: boolean | null,
  ): Promise<ApiKeyModel[]> {
    return this.apiKeysService.listByProject(
      projectId,
      includeRevoked ?? false,
    );
  }

  @UseGuards(GqlAuthGuard, OrgRoleGuard)
  @RequireOrgRole(OrgRole.ADMIN)
  @Mutation(() => CreateApiKeyPayload)
  async createApiKey(
    @Args('projectId', { type: () => ID }) projectId: string,
    @Args('input') input: CreateApiKeyInput,
    @CurrentUser() user: AuthUser,
  ): Promise<CreateApiKeyPayload> {
    return this.apiKeysService.create(user.id, projectId, input);
  }

  @UseGuards(GqlAuthGuard)
  @Mutation(() => ApiKeyModel)
  async revokeApiKey(
    @Args('apiKeyId', { type: () => ID }) apiKeyId: string,
    @CurrentUser() user: AuthUser,
    @Context() ctx: GqlContext,
  ): Promise<ApiKeyModel> {
    return this.apiKeysService.revoke(user.id, apiKeyId, ctx.loaders);
  }

  @ResolveField(() => [ApiKeyScopeEnum])
  scopes(@Parent() apiKey: ApiKey): ApiKeyScopeEnum[] {
    return normalizeApiKeyScopes(apiKey.scopes);
  }

  @ResolveField(() => UserModel, { nullable: true })
  async createdBy(
    @Parent() apiKey: ApiKeyModel,
    @Context() ctx: GqlContext,
  ): Promise<UserModel | null> {
    if (!apiKey.createdById) return null;
    return ctx.loaders.userById.load(apiKey.createdById);
  }
}

@Resolver(() => ProjectModel)
export class ProjectApiKeysResolver {
  constructor(
    private readonly apiKeysService: ApiKeysService,
    private readonly authorizationService: AuthorizationService,
  ) {}

  @ResolveField(() => [ApiKeyModel])
  async apiKeys(
    @Parent() project: ProjectModel,
    @Context() ctx: GqlContext,
  ): Promise<ApiKeyModel[]> {
    const user = ctx.user ?? ctx.req?.user;
    if (!user) {
      throw new DomainError('UNAUTHENTICATED', 'Authentication required');
    }
    await this.authorizationService.requireOrgRole(
      user.id,
      project.organizationId,
      OrgRole.ADMIN,
      ctx.loaders,
    );
    return this.apiKeysService.listByProject(project.id, false);
  }
}