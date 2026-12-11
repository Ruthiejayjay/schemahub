import { Field, ID, InputType, ObjectType } from "@nestjs/graphql";
import { OrgRole } from "@prisma/client";

@ObjectType("Organization")
export class OrganizationModel {
  @Field(() => ID)
  id: string;

  @Field()
  name: string;

  @Field()
  slug: string;

  @Field()
  createdAt: Date;

  @Field()
  updatedAt: Date;
}

@ObjectType("OrganizationMember")
export class OrganizationMemberModel {
  @Field(() => ID)
  id: string;

  @Field(() => ID)
  organizationId: string;

  @Field(() => ID)
  userId: string;

  @Field(() => OrgRole)
  role: OrgRole;

  @Field()
  createdAt: Date;
}

@InputType()
export class CreateOrganizationInput {
  @Field()
  name: string;
  @Field(() => String, { nullable: true })
  slug?: string | null;
}
@InputType()
export class UpdateOrganizationInput {
  @Field(() => String, { nullable: true })
  name?: string | null;
  @Field(() => String, { nullable: true })
  slug?: string | null;
}
@InputType()
export class AddOrganizationMemberInput {
  @Field()
  email: string;
  @Field(() => OrgRole)
  role: OrgRole;
}
