import { Field, ID, InputType, Int, ObjectType } from '@nestjs/graphql';
import { DeliveryStatus, Prisma } from '@prisma/client';
import { PageInfo } from '../../common/pagination/cursor.util';
import {
  GraphQLJSONObject,
  WebhookEventTypeEnum,
} from '../../graphql/enums';

@ObjectType('WebhookEndpoint')
export class WebhookEndpointModel {
  @Field(() => ID)
  id: string;

  @Field(() => ID)
  projectId: string;

  @Field()
  name: string;

  @Field()
  url: string;

  @Field()
  isActive: boolean;

  @Field(() => Int)
  consecutiveFailures: number;

  @Field(() => String, { nullable: true })
  disabledReason: string | null;

  @Field()
  createdAt: Date;

  @Field()
  updatedAt: Date;
}

@ObjectType()
export class CreateWebhookEndpointPayload {
  @Field(() => WebhookEndpointModel)
  endpoint: WebhookEndpointModel;

  @Field({
    description:
      'Displayed once at creation; store securely to verify X-SchemaHub-Signature-256.',
  })
  signingSecret: string;
}

@ObjectType()
export class RotateWebhookSecretPayload {
  @Field(() => WebhookEndpointModel)
  endpoint: WebhookEndpointModel;

  @Field({
    description:
      'New signing secret displayed once; replaces the previous secret immediately.',
  })
  signingSecret: string;
}

@ObjectType('WebhookDeliveryAttempt')
export class WebhookDeliveryAttemptModel {
  @Field(() => ID)
  id: string;

  @Field(() => ID)
  deliveryId: string;

  @Field(() => Int)
  attemptNumber: number;

  @Field(() => Int, { nullable: true })
  httpStatus: number | null;

  @Field(() => Int)
  durationMs: number;

  @Field(() => String, { nullable: true })
  responseBodyPreview: string | null;

  @Field(() => String, { nullable: true })
  errorCode: string | null;

  @Field(() => String, { nullable: true })
  errorMessage: string | null;

  @Field()
  createdAt: Date;
}

@ObjectType('WebhookDelivery')
export class WebhookDeliveryModel {
  @Field(() => ID)
  id: string;

  @Field(() => ID)
  webhookEndpointId: string;

  @Field(() => ID)
  projectId: string;

  @Field()
  eventType: string;

  @Field(() => GraphQLJSONObject)
  payload: Prisma.JsonValue;

  @Field(() => DeliveryStatus)
  status: DeliveryStatus;

  @Field(() => Int)
  attemptCount: number;

  @Field(() => Date, { nullable: true })
  nextRetryAt: Date | null;

  @Field(() => Date, { nullable: true })
  completedAt: Date | null;

  @Field()
  createdAt: Date;
}

@ObjectType()
export class WebhookDeliveryEdge {
  @Field()
  cursor: string;

  @Field(() => WebhookDeliveryModel)
  node: WebhookDeliveryModel;
}

@ObjectType()
export class WebhookDeliveryConnection {
  @Field(() => [WebhookDeliveryEdge])
  edges: WebhookDeliveryEdge[];

  @Field(() => PageInfo)
  pageInfo: PageInfo;
}

@InputType()
export class CreateWebhookEndpointInput {
  @Field()
  name: string;

  @Field()
  url: string;

  @Field(() => [WebhookEventTypeEnum])
  subscribedEvents: WebhookEventTypeEnum[];
}

@InputType()
export class UpdateWebhookEndpointInput {
  @Field(() => String, { nullable: true })
  name?: string | null;

  @Field(() => String, { nullable: true })
  url?: string | null;

  @Field(() => [WebhookEventTypeEnum], { nullable: true })
  subscribedEvents?: WebhookEventTypeEnum[] | null;

  @Field(() => Boolean, { nullable: true })
  isActive?: boolean | null;
}