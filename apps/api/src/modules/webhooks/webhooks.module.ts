import { Module } from "@nestjs/common";
import { GraphqlSupportModule } from "../../graphql/graphql-support.module";
import { AuditModule } from "../audit/audit.module";
import { AuthModule } from "../auth/auth.module";
import { WebhookQueueService } from "./webhook-queue.service";
import { WebhookDeliveryResolver, WebhooksResolver } from "./webhooks.resolver";
import { WebhooksService } from "./webhooks.service";
import { WebhookWorkerService } from "./webhook-worker.service";
import { WebhookProcessorService } from "./webhook-processor.service";

@Module({
  imports: [AuthModule, AuditModule, GraphqlSupportModule],
  providers: [
    WebhookQueueService,
    WebhookProcessorService,
    WebhookWorkerService,
    WebhooksService,
    WebhooksResolver,
    WebhookDeliveryResolver,
  ],
  exports: [
    WebhookQueueService,
    WebhookProcessorService,
    WebhookWorkerService,
    WebhooksService,
  ],
})
export class WebhooksModule {}
