import { Injectable } from "@nestjs/common";
import { OrgRole, Project } from "@prisma/client";
import { hasRequiredOrgRole } from "../../common/auth/auth.types";
import { DomainError } from "../../common/errors/domain.error";
import { assertUuid } from "../../common/validation/zod.util";
import { DataLoaders, orgUserKey } from "../../graphql/dataloaders.factory";
import { PrismaService } from "../../prisma/prisma.service";

@Injectable()
export class AuthorizationService {
  constructor(private readonly prisma: PrismaService) {}

  async getOrgRole(
    userId: string,
    organizationId: string,
    loaders?: DataLoaders,
  ): Promise<OrgRole | null> {
    assertUuid(userId, "userId");
    assertUuid(organizationId, "organizationId");

    if (loaders) {
      return loaders.memberRoleByOrgAndUser.load(
        orgUserKey(organizationId, userId),
      );
    }

    const membership = await this.prisma.organizationMember.findUnique({
      where: { organizationId_userId: { organizationId, userId } },
      select: { role: true },
    });
    return membership?.role ?? null;
  }

  async requireOrgRole(
    userId: string,
    organizationId: string,
    minRole: OrgRole,
    loaders?: DataLoaders,
  ): Promise<OrgRole> {
    const role = await this.getOrgRole(userId, organizationId, loaders);
    if (!role) {
      throw new DomainError(
        "FORBIDDEN",
        "You do not have access to this organization",
      );
    }
    if (!hasRequiredOrgRole(role, minRole)) {
      throw new DomainError(
        "FORBIDDEN",
        `Requires ${minRole} role or higher in this organization`,
        { requiredRole: minRole, actualRole: role },
      );
    }
    return role;
  }

  async requireProjectRole(
    userId: string,
    projectId: string,
    minRole: OrgRole,
    loaders?: DataLoaders,
  ): Promise<{ project: Project; role: OrgRole }> {
    assertUuid(projectId, "projectId");

    const project = loaders
      ? await loaders.projectById.load(projectId)
      : await this.prisma.project.findUnique({ where: { id: projectId } });

    if (!project) {
      throw new DomainError("NOT_FOUND", "Project not found");
    }

    const role = await this.requireOrgRole(
      userId,
      project.organizationId,
      minRole,
      loaders,
    );

    return { project, role };
  }

  async requireProjectSubscriptionAccess(
    user: { id: string } | undefined,
    projectId: string,
  ): Promise<{ project: Project; role: OrgRole }> {
    if (!user) {
      throw new DomainError(
        "UNAUTHENTICATED",
        "Authentication required for subscriptions",
      );
    }
    return this.requireProjectRole(user.id, projectId, OrgRole.VIEWER);
  }
}
