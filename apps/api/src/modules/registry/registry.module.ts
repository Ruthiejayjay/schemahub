import { Module } from "@nestjs/common";
import { ProjectRegistryResolver, RegistryResolver } from "./registry.resolver";
import { RegistryService } from "./registry.service";
import { ApiKeysModule } from "../api-keys/api-keys.module";
import { CiRegistryController } from "./ci-registry.controller";
import { WebhooksModule } from "../webhooks/webhooks.module";

@Module({
  imports: [ApiKeysModule, WebhooksModule],
  controllers: [CiRegistryController],
  providers: [RegistryService, RegistryResolver, ProjectRegistryResolver],
  exports: [RegistryService],
})
export class RegistryModule {}
