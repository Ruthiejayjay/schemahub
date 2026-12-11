import { Module } from "@nestjs/common";
import { ApiKeyAuthGuard } from "./api-key-auth.guard";
import { ApiKeysResolver, ProjectApiKeysResolver } from "./api-keys.resolver";
import { ApiKeysService } from "./api-keys.service";

@Module({
  providers: [
    ApiKeysService,
    ApiKeyAuthGuard,
    ApiKeysResolver,
    ProjectApiKeysResolver,
  ],
  exports: [ApiKeysService, ApiKeyAuthGuard],
})
export class ApiKeysModule {}
