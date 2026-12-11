import { Field, ID, InputType, ObjectType } from '@nestjs/graphql';
import { ApiKeyScopeEnum } from '../../graphql/enums';

@ObjectType('ApiKey')
export class ApiKeyModel {
  @Field(() => ID)
  id: string;

  @Field(() => ID)
  projectId: string;

  @Field(() => ID, { nullable: true })
  createdById: string | null;

  @Field()
  name: string;

  @Field()
  keyPrefix: string;

  @Field(() => Date, { nullable: true })
  lastUsedAt: Date | null;

  @Field(() => Date, { nullable: true })
  expiresAt: Date | null;

  @Field(() => Date, { nullable: true })
  revokedAt: Date | null;

  @Field()
  createdAt: Date;
}

@ObjectType()
export class CreateApiKeyPayload {
  @Field(() => ApiKeyModel)
  apiKey: ApiKeyModel;

  @Field({ description: 'Displayed once at creation; store securely.' })
  plainTextKey: string;
}

@InputType()
export class CreateApiKeyInput {
  @Field()
  name: string;

  @Field(() => [ApiKeyScopeEnum])
  scopes: ApiKeyScopeEnum[];

  @Field(() => Date, { nullable: true })
  expiresAt?: Date | null;
}