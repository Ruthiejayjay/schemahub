import { Field, ID, ObjectType } from "@nestjs/graphql";
import { GraphQLJSONObject } from "../../graphql/enums";
import { Prisma } from "@prisma/client";
import { PageInfo } from "../../common/pagination/cursor.util";

@ObjectType("AuditLog")
export class AuditLogModel {
  @Field(() => ID)
  id: string;

  @Field(() => ID)
  organizationId: string;

  @Field(() => ID, { nullable: true })
  projectId: string | null;

  @Field(() => ID, { nullable: true })
  actorUserId: string | null;

  @Field(() => ID, { nullable: true })
  actorApiKeyId: string | null;

  @Field()
  action: string;

  @Field()
  resourceType: string;

  @Field(() => ID)
  resourceId: string;

  @Field(() => GraphQLJSONObject)
  metadata: Prisma.JsonValue;

  @Field()
  createdAt: Date;
}

@ObjectType()
export class AuditLogEdge {
  @Field()
  cursor: string;

  @Field(() => AuditLogModel)
  node: AuditLogModel;
}

@ObjectType()
export class AuditLogConnection {
  @Field(() => [AuditLogEdge])
  edges: AuditLogEdge[];
  @Field(() => PageInfo)
  pageInfo: PageInfo;
}
