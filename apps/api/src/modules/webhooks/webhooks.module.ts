import { Module } from '@nestjs/common';
import { GraphqlSupportModule } from '../../graphql/graphql-support.module';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { WebhookQueueService } from './webhook-queue.service';
import {
  WebhookDeliveryResolver,
  WebhooksResolver,
} from './webhooks.resolver';
import { WebhooksService } from './webhooks.service';

@Module({
  imports: [AuthModule, AuditModule, GraphqlSupportModule],
  providers: [
    WebhookQueueService,
    WebhooksService,
    WebhooksResolver,
    WebhookDeliveryResolver,
  ],
  exports: [WebhookQueueService, WebhooksService],
})
export class WebhooksModule {}