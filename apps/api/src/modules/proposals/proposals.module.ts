import { Module } from '@nestjs/common';
import { RegistryModule } from '../registry/registry.module';
import { WebhooksModule } from '../webhooks/webhooks.module';
import {
  ProjectProposalsResolver,
  ProposalReviewsResolver,
  ProposalsResolver,
} from './proposals.resolver';
import { ProposalsService } from './proposals.service';

@Module({
  imports: [RegistryModule, WebhooksModule],
  providers: [
    ProposalsService,
    ProposalsResolver,
    ProposalReviewsResolver,
    ProjectProposalsResolver,
  ],
  exports: [ProposalsService],
})
export class ProposalsModule {}