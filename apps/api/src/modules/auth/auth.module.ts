import { Global, Module } from "@nestjs/common";
import { AuthService } from "./auth.service";
import { AuthorizationService } from "./authorization.service";
import { GqlAuthGuard } from "./gql-auth.guard";
import { OrgRoleGuard } from "./org-role.guard";
import { AuthResolver } from "./auth.resolver";

@Global()
@Module({
  providers: [
    AuthService,
    AuthorizationService,
    GqlAuthGuard,
    OrgRoleGuard,
    AuthResolver,
  ],
  exports: [AuthService, AuthorizationService, GqlAuthGuard, OrgRoleGuard],
})
export class AuthModule {}
