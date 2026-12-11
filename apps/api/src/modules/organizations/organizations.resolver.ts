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
} from '@nestjs/graphql';
import { OrgRole } from '@prisma/client';
import type { AuthUser } from '../../common/auth/auth.types';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { DomainError } from '../../common/errors/domain.error';
import { orgUserKey } from '../../graphql/dataloaders.factory';
import type { GqlContext } from '../../graphql/gql-context.type';
import { AuditLogConnection } from '../audit/audit.models';
import { AuditService } from '../audit/audit.service';
import { UserModel } from '../auth/auth.models';
import { GqlAuthGuard } from '../auth/gql-auth.guard';
import { OrgRoleGuard, RequireOrgRole } from '../auth/org-role.guard';
import {
  AddOrganizationMemberInput,
  CreateOrganizationInput,
  OrganizationMemberModel,
  OrganizationModel,
  UpdateOrganizationInput,
} from './organizations.models';
import { OrganizationsService } from './organizations.service';

@Resolver(() => OrganizationModel)
export class OrganizationsResolver {
  constructor(
    private readonly organizationsService: OrganizationsService,
    private readonly auditService: AuditService,
  ) {}

  @UseGuards(GqlAuthGuard)
  @Query(() => [OrganizationModel])
  async myOrganizations(
    @CurrentUser() user: AuthUser,
  ): Promise<OrganizationModel[]> {
    return this.organizationsService.listForUser(user.id);
  }

  @UseGuards(GqlAuthGuard)
  @Query(() => OrganizationModel)
  async organization(
    @Args('slug') slug: string,
    @CurrentUser() user: AuthUser,
    @Context() ctx: GqlContext,
  ): Promise<OrganizationModel> {
    return this.organizationsService.findBySlugForUser(
      user.id,
      slug,
      ctx.loaders,
    );
  }

  @UseGuards(GqlAuthGuard, OrgRoleGuard)
  @RequireOrgRole(OrgRole.VIEWER)
  @Query(() => OrganizationModel)
  async organizationById(
    @Args('organizationId', { type: () => ID }) organizationId: string,
    @Context() ctx: GqlContext,
  ): Promise<OrganizationModel> {
    return this.organizationsService.findById(organizationId, ctx.loaders);
  }

  @UseGuards(GqlAuthGuard)
  @Mutation(() => OrganizationModel)
  async createOrganization(
    @Args('input') input: CreateOrganizationInput,
    @CurrentUser() user: AuthUser,
  ): Promise<OrganizationModel> {
    return this.organizationsService.create(user.id, input);
  }

  @UseGuards(GqlAuthGuard, OrgRoleGuard)
  @RequireOrgRole(OrgRole.OWNER)
  @Mutation(() => OrganizationModel)
  async updateOrganization(
    @Args('organizationId', { type: () => ID }) organizationId: string,
    @Args('input') input: UpdateOrganizationInput,
    @CurrentUser() user: AuthUser,
  ): Promise<OrganizationModel> {
    return this.organizationsService.update(user.id, organizationId, input);
  }

  @UseGuards(GqlAuthGuard, OrgRoleGuard)
  @RequireOrgRole(OrgRole.OWNER)
  @Mutation(() => Boolean)
  async deleteOrganization(
    @Args('organizationId', { type: () => ID }) organizationId: string,
  ): Promise<boolean> {
    return this.organizationsService.delete(organizationId);
  }

  @UseGuards(GqlAuthGuard, OrgRoleGuard)
  @RequireOrgRole(OrgRole.OWNER)
  @Mutation(() => OrganizationMemberModel)
  async addOrganizationMember(
    @Args('organizationId', { type: () => ID }) organizationId: string,
    @Args('input') input: AddOrganizationMemberInput,
    @CurrentUser() user: AuthUser,
  ): Promise<OrganizationMemberModel> {
    return this.organizationsService.addMember(user.id, organizationId, input);
  }

  @UseGuards(GqlAuthGuard, OrgRoleGuard)
  @RequireOrgRole(OrgRole.OWNER)
  @Mutation(() => OrganizationMemberModel)
  async updateOrganizationMemberRole(
    @Args('organizationId', { type: () => ID }) organizationId: string,
    @Args('userId', { type: () => ID }) userId: string,
    @Args('role', { type: () => OrgRole }) role: OrgRole,
    @CurrentUser() user: AuthUser,
  ): Promise<OrganizationMemberModel> {
    return this.organizationsService.updateMemberRole(
      user.id,
      organizationId,
      userId,
      role,
    );
  }

  @UseGuards(GqlAuthGuard)
  @Mutation(() => Boolean)
  async removeOrganizationMember(
    @Args('organizationId', { type: () => ID }) organizationId: string,
    @Args('userId', { type: () => ID }) userId: string,
    @CurrentUser() user: AuthUser,
    @Context() ctx: GqlContext,
  ): Promise<boolean> {
    return this.organizationsService.removeMember(
      user.id,
      organizationId,
      userId,
      ctx.loaders,
    );
  }

  @ResolveField(() => OrgRole, { nullable: true })
  async myRole(
    @Parent() org: OrganizationModel,
    @Context() ctx: GqlContext,
  ): Promise<OrgRole | null> {
    const user = ctx.user ?? ctx.req?.user;
    if (!user) return null;
    return ctx.loaders.memberRoleByOrgAndUser.load(orgUserKey(org.id, user.id));
  }

  @ResolveField(() => Int)
  async memberCount(
    @Parent() org: OrganizationModel,
    @Context() ctx: GqlContext,
  ): Promise<number> {
    return ctx.loaders.memberCountByOrgId.load(org.id);
  }

  @ResolveField(() => Int)
  async projectCount(
    @Parent() org: OrganizationModel,
    @Context() ctx: GqlContext,
  ): Promise<number> {
    return ctx.loaders.projectCountByOrgId.load(org.id);
  }

  @ResolveField(() => [OrganizationMemberModel])
  async members(
    @Parent() org: OrganizationModel,
    @Context() ctx: GqlContext,
  ): Promise<OrganizationMemberModel[]> {
    return ctx.loaders.membersByOrgId.load(org.id);
  }

  @ResolveField(() => AuditLogConnection)
  async auditLogs(
    @Parent() org: OrganizationModel,
    @Args('first', { type: () => Int, nullable: true }) first?: number | null,
    @Args('after', { type: () => String, nullable: true })
    after?: string | null,
  ): Promise<AuditLogConnection> {
    return this.auditService.listByOrganization(org.id, first, after);
  }
}

@Resolver(() => OrganizationMemberModel)
export class OrganizationMemberResolver {
  @ResolveField(() => UserModel)
  async user(
    @Parent() member: OrganizationMemberModel,
    @Context() ctx: GqlContext,
  ): Promise<UserModel> {
    const user = await ctx.loaders.userById.load(member.userId);
    if (!user) {
      throw new DomainError('NOT_FOUND', 'Member user account not found');
    }
    return user;
  }
}
