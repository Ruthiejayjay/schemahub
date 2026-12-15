import { UseGuards } from '@nestjs/common';
import {
  Args,
  Context,
  ID,
  Int,
  Mutation,
  Parent,
  Query,
  ResolveField,
  Resolver,
  Subscription,
} from '@nestjs/graphql';
import {
  DeliveryStatus,
  OrgRole,
  WebhookDelivery,
  WebhookEndpoint,
} from '@prisma/client';
import type { AuthUser } from '../../common/auth/auth.types';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { WebhookEventTypeEnum } from '../../graphql/enums';
import type { GqlContext } from '../../graphql/gql-context.type';
import { PUBSUB_CHANNELS } from '../../redis/pubsub.channels';
import { PubSubService } from '../../redis/pubsub.service';
import { AuthorizationService } from '../auth/authorization.service';
import { GqlAuthGuard } from '../auth/gql-auth.guard';
import { OrgRoleGuard, RequireOrgRole } from '../auth/org-role.guard';
import { normalizeWebhookEvents } from './webhook-events';
import {
  CreateWebhookEndpointInput,
  CreateWebhookEndpointPayload,
  RotateWebhookSecretPayload,
  UpdateWebhookEndpointInput,
  WebhookDeliveryAttemptModel,
  WebhookDeliveryConnection,
  WebhookDeliveryModel,
  WebhookEndpointModel,
} from './webhooks.models';
import { WebhooksService } from './webhooks.service';

@Resolver(() => WebhookEndpointModel)
export class WebhooksResolver {
  constructor(
    private readonly webhooksService: WebhooksService,
    private readonly authorizationService: AuthorizationService,
    private readonly pubSubService: PubSubService,
  ) {}

  @UseGuards(GqlAuthGuard, OrgRoleGuard)
  @RequireOrgRole(OrgRole.VIEWER)
  @Query(() => [WebhookEndpointModel])
  async webhookEndpoints(
    @Args('projectId', { type: () => ID }) projectId: string,
  ): Promise<WebhookEndpointModel[]> {
    return this.webhooksService.listEndpoints(projectId);
  }

  @UseGuards(GqlAuthGuard, OrgRoleGuard)
  @RequireOrgRole(OrgRole.VIEWER)
  @Query(() => WebhookDeliveryConnection)
  async webhookDeliveries(
    @Args('projectId', { type: () => ID }) projectId: string,
    @Args('endpointId', { type: () => ID, nullable: true })
    endpointId?: string | null,
    @Args('status', { type: () => DeliveryStatus, nullable: true })
    status?: DeliveryStatus | null,
    @Args('first', { type: () => Int, nullable: true }) first?: number | null,
    @Args('after', { type: () => String, nullable: true })
    after?: string | null,
  ): Promise<WebhookDeliveryConnection> {
    return this.webhooksService.listDeliveries(projectId, {
      endpointId,
      status,
      first,
      after,
    });
  }

  @UseGuards(GqlAuthGuard)
  @Query(() => WebhookDeliveryModel)
  async webhookDelivery(
    @Args('deliveryId', { type: () => ID }) deliveryId: string,
    @CurrentUser() user: AuthUser,
    @Context() ctx: GqlContext,
  ): Promise<WebhookDeliveryModel> {
    return this.webhooksService.getDeliveryById(user.id, deliveryId, ctx.loaders);
  }

  @UseGuards(GqlAuthGuard, OrgRoleGuard)
  @RequireOrgRole(OrgRole.ADMIN)
  @Mutation(() => CreateWebhookEndpointPayload)
  async createWebhookEndpoint(
    @Args('projectId', { type: () => ID }) projectId: string,
    @Args('input') input: CreateWebhookEndpointInput,
    @CurrentUser() user: AuthUser,
  ): Promise<CreateWebhookEndpointPayload> {
    return this.webhooksService.createEndpoint(user.id, projectId, input);
  }

  @UseGuards(GqlAuthGuard)
  @Mutation(() => WebhookEndpointModel)
  async updateWebhookEndpoint(
    @Args('endpointId', { type: () => ID }) endpointId: string,
    @Args('input') input: UpdateWebhookEndpointInput,
    @CurrentUser() user: AuthUser,
    @Context() ctx: GqlContext,
  ): Promise<WebhookEndpointModel> {
    return this.webhooksService.updateEndpoint(
      user.id,
      endpointId,
      input,
      ctx.loaders,
    );
  }

  @UseGuards(GqlAuthGuard)
  @Mutation(() => RotateWebhookSecretPayload)
  async rotateWebhookSecret(
    @Args('endpointId', { type: () => ID }) endpointId: string,
    @CurrentUser() user: AuthUser,
    @Context() ctx: GqlContext,
  ): Promise<RotateWebhookSecretPayload> {
    return this.webhooksService.rotateSecret(user.id, endpointId, ctx.loaders);
  }

  @UseGuards(GqlAuthGuard)
  @Mutation(() => Boolean)
  async deleteWebhookEndpoint(
    @Args('endpointId', { type: () => ID }) endpointId: string,
    @CurrentUser() user: AuthUser,
    @Context() ctx: GqlContext,
  ): Promise<boolean> {
    return this.webhooksService.deleteEndpoint(user.id, endpointId, ctx.loaders);
  }

  @UseGuards(GqlAuthGuard)
  @Mutation(() => WebhookDeliveryModel)
  async replayWebhookDelivery(
    @Args('deliveryId', { type: () => ID }) deliveryId: string,
    @CurrentUser() user: AuthUser,
    @Context() ctx: GqlContext,
  ): Promise<WebhookDeliveryModel> {
    return this.webhooksService.replayDelivery(user.id, deliveryId, ctx.loaders);
  }

  @Subscription(() => WebhookDeliveryModel, {
    resolve: (payload: WebhookDelivery, _args, ctx: GqlContext) => {
      ctx.loaders.webhookEndpointById.clear(payload.webhookEndpointId);
      ctx.loaders.attemptsByDeliveryId.clear(payload.id);
      return payload;
    },
  })
  async webhookDeliveryUpdated(
    @Args('projectId', { type: () => ID }) projectId: string,
    @Context() ctx: GqlContext,
  ): Promise<AsyncIterableIterator<WebhookDelivery>> {
    await this.authorizationService.requireProjectSubscriptionAccess(
      ctx.user ?? ctx.req?.user,
      projectId,
    );
    return this.pubSubService.subscribe<WebhookDelivery>(
      PUBSUB_CHANNELS.webhookDeliveryUpdated(projectId),
    );
  }

  @ResolveField(() => [WebhookEventTypeEnum])
  subscribedEvents(@Parent() endpoint: WebhookEndpoint): WebhookEventTypeEnum[] {
    return normalizeWebhookEvents(
      endpoint.subscribedEvents,
    ) as WebhookEventTypeEnum[];
  }
}

@Resolver(() => WebhookDeliveryModel)
export class WebhookDeliveryResolver {
  @ResolveField(() => WebhookEndpointModel, { nullable: true })
  async endpoint(
    @Parent() delivery: WebhookDelivery,
    @Context() ctx: GqlContext,
  ): Promise<WebhookEndpointModel | null> {
    return ctx.loaders.webhookEndpointById.load(delivery.webhookEndpointId);
  }

  @ResolveField(() => [WebhookDeliveryAttemptModel])
  async attempts(
    @Parent() delivery: WebhookDelivery,
    @Context() ctx: GqlContext,
  ): Promise<WebhookDeliveryAttemptModel[]> {
    return ctx.loaders.attemptsByDeliveryId.load(delivery.id);
  }
}