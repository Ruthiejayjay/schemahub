import { UseGuards } from "@nestjs/common";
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
} from "@nestjs/graphql";
import { OrgRole, Project } from "@prisma/client";
import type { AuthUser } from "../../common/auth/auth.types";
import { CurrentUser } from "../../common/auth/current-user.decorator";
import { DomainError } from "../../common/errors/domain.error";
import type { GqlContext } from "../../graphql/gql-context.type";
import { AuditLogConnection } from "../audit/audit.models";
import { AuditService } from "../audit/audit.service";
import { GqlAuthGuard } from "../auth/gql-auth.guard";
import { OrgRoleGuard, RequireOrgRole } from "../auth/org-role.guard";
import { OrganizationModel } from "../organizations/organizations.models";
import { normalizeGovernancePolicy } from "./governance-policy.util";
import {
  CreateProjectInput,
  GovernancePolicyModel,
  ProjectConnection,
  ProjectModel,
  UpdateProjectInput,
} from "./projects.models";
import { ProjectsService } from "./projects.service";

@Resolver(() => ProjectModel)
export class ProjectsResolver {
  constructor(
    private readonly projectsService: ProjectsService,
    private readonly auditService: AuditService,
  ) {}

  @UseGuards(GqlAuthGuard, OrgRoleGuard)
  @RequireOrgRole(OrgRole.VIEWER)
  @Query(() => ProjectConnection)
  async projects(
    @Args("organizationId", { type: () => ID }) organizationId: string,
    @Args("first", { type: () => Int, nullable: true }) first?: number | null,
    @Args("after", { type: () => String, nullable: true })
    after?: string | null,
  ): Promise<ProjectConnection> {
    return this.projectsService.listByOrganization(
      organizationId,
      first,
      after,
    );
  }

  @UseGuards(GqlAuthGuard)
  @Query(() => ProjectModel)
  async project(
    @Args("orgSlug") orgSlug: string,
    @Args("projectSlug") projectSlug: string,
    @CurrentUser() user: AuthUser,
    @Context() ctx: GqlContext,
  ): Promise<ProjectModel> {
    return this.projectsService.findBySlugsForUser(
      user.id,
      orgSlug,
      projectSlug,
      ctx.loaders,
    );
  }

  @UseGuards(GqlAuthGuard, OrgRoleGuard)
  @RequireOrgRole(OrgRole.VIEWER)
  @Query(() => ProjectModel)
  async projectById(
    @Args("projectId", { type: () => ID }) projectId: string,
    @Context() ctx: GqlContext,
  ): Promise<ProjectModel> {
    return this.projectsService.findById(projectId, ctx.loaders);
  }

  @UseGuards(GqlAuthGuard, OrgRoleGuard)
  @RequireOrgRole(OrgRole.ADMIN)
  @Mutation(() => ProjectModel)
  async createProject(
    @Args("organizationId", { type: () => ID }) organizationId: string,
    @Args("input") input: CreateProjectInput,
    @CurrentUser() user: AuthUser,
  ): Promise<ProjectModel> {
    return this.projectsService.create(user.id, organizationId, input);
  }

  @UseGuards(GqlAuthGuard, OrgRoleGuard)
  @RequireOrgRole(OrgRole.ADMIN)
  @Mutation(() => ProjectModel)
  async updateProject(
    @Args("projectId", { type: () => ID }) projectId: string,
    @Args("input") input: UpdateProjectInput,
    @CurrentUser() user: AuthUser,
  ): Promise<ProjectModel> {
    return this.projectsService.update(user.id, projectId, input);
  }

  @UseGuards(GqlAuthGuard, OrgRoleGuard)
  @RequireOrgRole(OrgRole.ADMIN)
  @Mutation(() => Boolean)
  async deleteProject(
    @Args("projectId", { type: () => ID }) projectId: string,
    @CurrentUser() user: AuthUser,
  ): Promise<boolean> {
    return this.projectsService.delete(user.id, projectId);
  }

  @ResolveField(() => GovernancePolicyModel)
  governancePolicy(@Parent() project: Project): GovernancePolicyModel {
    return normalizeGovernancePolicy(project.governancePolicy);
  }

  @ResolveField(() => OrganizationModel)
  async organization(
    @Parent() project: ProjectModel,
    @Context() ctx: GqlContext,
  ): Promise<OrganizationModel> {
    const org = await ctx.loaders.organizationById.load(project.organizationId);
    if (!org) {
      throw new DomainError("NOT_FOUND", "Organization not found");
    }
    return org;
  }

  @ResolveField(() => AuditLogConnection)
  async auditLogs(
    @Parent() project: ProjectModel,
    @Args("first", { type: () => Int, nullable: true }) first?: number | null,
    @Args("after", { type: () => String, nullable: true })
    after?: string | null,
  ): Promise<AuditLogConnection> {
    return this.auditService.listByProject(project.id, first, after);
  }
}

@Resolver(() => OrganizationModel)
export class OrganizationProjectsResolver {
  @ResolveField(() => [ProjectModel])
  async projects(
    @Parent() org: OrganizationModel,
    @Context() ctx: GqlContext,
  ): Promise<ProjectModel[]> {
    return ctx.loaders.projectsByOrgId.load(org.id);
  }
}
