import { UseGuards } from "@nestjs/common";
import {
  Args,
  Context,
  ID,
  Int,
  Parent,
  Query,
  ResolveField,
  Resolver,
} from "@nestjs/graphql";
import { OrgRole } from "@prisma/client";
import type { GqlContext } from "../../graphql/gql-context.type";
import { UserModel } from "../auth/auth.models";
import { GqlAuthGuard } from "../auth/gql-auth.guard";
import { OrgRoleGuard, RequireOrgRole } from "../auth/org-role.guard";
import { AuditLogConnection, AuditLogModel } from "./audit.models";
import { AuditService } from "./audit.service";

@Resolver(() => AuditLogModel)
export class AuditResolver {
  constructor(private readonly auditService: AuditService) {}

  @UseGuards(GqlAuthGuard, OrgRoleGuard)
  @RequireOrgRole(OrgRole.VIEWER)
  @Query(() => AuditLogConnection)
  async organizationAuditLogs(
    @Args("organizationId", { type: () => ID }) organizationId: string,
    @Args("first", { type: () => Int, nullable: true }) first?: number | null,
    @Args("after", { type: () => String, nullable: true })
    after?: string | null,
  ): Promise<AuditLogConnection> {
    return this.auditService.listByOrganization(organizationId, first, after);
  }

  @UseGuards(GqlAuthGuard, OrgRoleGuard)
  @RequireOrgRole(OrgRole.VIEWER)
  @Query(() => AuditLogConnection)
  async projectAuditLogs(
    @Args("projectId", { type: () => ID }) projectId: string,
    @Args("first", { type: () => Int, nullable: true }) first?: number | null,
    @Args("after", { type: () => String, nullable: true })
    after?: string | null,
  ): Promise<AuditLogConnection> {
    return this.auditService.listByProject(projectId, first, after);
  }

  @ResolveField(() => UserModel, { nullable: true })
  async actorUser(
    @Parent() log: AuditLogModel,
    @Context() ctx: GqlContext,
  ): Promise<UserModel | null> {
    if (!log.actorUserId) return null;
    return ctx.loaders.userById.load(log.actorUserId);
  }
}
