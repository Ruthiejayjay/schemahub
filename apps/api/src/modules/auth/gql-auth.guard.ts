import { CanActivate, ExecutionContext, Injectable } from "@nestjs/common";
import { AuthService } from "./auth.service";
import { GqlExecutionContext } from "@nestjs/graphql";
import { GqlContext } from "../../graphql/gql-context.type";
import { DomainError } from "../../common/errors/domain.error";

@Injectable()
export class GqlAuthGuard implements CanActivate {
  constructor(private readonly authService: AuthService) {}
  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType<"graphql" | "http">() === "graphql") {
      const gqlCtx =
        GqlExecutionContext.create(context).getContext<GqlContext>();

      if (gqlCtx.user) return true;

      const token = this.authService.extractBearerToken(
        gqlCtx.req?.headers?.authorization,
      );
      if (!token) {
        throw new DomainError("UNAUTHENTICATED", "Authentication required");
      }

      const user = await this.authService.verifyAccessToken(
        token,
        gqlCtx.loaders,
      );
      gqlCtx.user = user;
      if (gqlCtx.req) gqlCtx.req.user = user;
      return true;
    }

    const req = context.switchToHttp().getRequest<{
      headers?: { authorization?: string | string[] };
      user?: unknown;
    }>();
    const token = this.authService.extractBearerToken(
      req?.headers?.authorization,
    );
    if (!token) {
      throw new DomainError("UNAUTHENTICATED", "Authentication required");
    }

    req.user = await this.authService.verifyAccessToken(token);
    return true;
  }
}
