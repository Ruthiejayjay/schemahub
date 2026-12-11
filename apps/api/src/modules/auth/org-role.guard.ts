import {
  CanActivate,
  ExecutionContext,
  Injectable,
  SetMetadata,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { GqlExecutionContext } from "@nestjs/graphql";
import { OrgRole } from "@prisma/client";
import { DomainError } from "../../common/errors/domain.error";
import type { GqlContext } from "../../graphql/gql-context.type";
import { AuthorizationService } from "./authorization.service";

export const REQUIRE_ORG_ROLE_KEY = "schemahub:require_org_role";

export const RequireOrgRole = (role: OrgRole) =>
  SetMetadata(REQUIRE_ORG_ROLE_KEY, role);

@Injectable()
export class OrgRoleGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly authorizationService: AuthorizationService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const requiredRole = this.reflector.getAllAndOverride<OrgRole | undefined>(
      REQUIRE_ORG_ROLE_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!requiredRole) return true;

    const gqlExec = GqlExecutionContext.create(context);
    const gqlCtx = gqlExec.getContext<GqlContext>();
    const args = gqlExec.getArgs<Record<string, unknown>>();
    const user = gqlCtx.user ?? gqlCtx.req?.user;

    if (!user) {
      throw new DomainError("UNAUTHENTICATED", "Authentication required");
    }

    const organizationId = args?.organizationId;
    if (typeof organizationId === "string" && organizationId.length > 0) {
      await this.authorizationService.requireOrgRole(
        user.id,
        organizationId,
        requiredRole,
        gqlCtx.loaders,
      );
      return true;
    }

    const projectId = args?.projectId;
    if (typeof projectId === "string" && projectId.length > 0) {
      await this.authorizationService.requireProjectRole(
        user.id,
        projectId,
        requiredRole,
        gqlCtx.loaders,
      );
      return true;
    }

    throw new DomainError(
      "FORBIDDEN",
      "Unable to resolve organization scope for authorization",
    );
  }
}
