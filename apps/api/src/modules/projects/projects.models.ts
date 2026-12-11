import { Field, ID, InputType, Int, ObjectType } from "@nestjs/graphql";
import { SchemaFormat } from "@prisma/client";
import { PageInfo } from "../../common/pagination/cursor.util";

@ObjectType("LintRulesConfig")
export class LintRulesConfigModel {
  @Field()
  typeNamesPascalCase: boolean;

  @Field()
  fieldNamesCamelCase: boolean;

  @Field()
  enumValuesScreamingSnake: boolean;

  @Field()
  inputTypeSuffix: boolean;

  @Field()
  requireDeprecationReason: boolean;

  @Field()
  requireDescriptions: boolean;
}

@ObjectType("GovernancePolicy")
export class GovernancePolicyModel {
  @Field()
  requireApprovalForBreaking: boolean;

  @Field()
  requireApprovalForDangerous: boolean;

  @Field(() => LintRulesConfigModel)
  lintRules: LintRulesConfigModel;
}

@ObjectType("Project")
export class ProjectModel {
  @Field(() => ID)
  id: string;

  @Field(() => ID)
  organizationId: string;

  @Field()
  name: string;

  @Field()
  slug: string;

  @Field(() => SchemaFormat)
  schemaFormat: SchemaFormat;

  @Field(() => String, { nullable: true })
  description: string | null;

  @Field(() => String, { nullable: true })
  targetEndpointUrl: string | null;

  @Field(() => ID, { nullable: true })
  currentVersionId: string | null;

  @Field(() => Int)
  latestVersionNumber: number;

  @Field()
  createdAt: Date;

  @Field()
  updatedAt: Date;
}

@ObjectType()
export class ProjectEdge {
  @Field()
  cursor: string;

  @Field(() => ProjectModel)
  node: ProjectModel;
}

@ObjectType()
export class ProjectConnection {
  @Field(() => [ProjectEdge])
  edges: ProjectEdge[];

  @Field(() => PageInfo)
  pageInfo: PageInfo;
}

@InputType()
export class LintRulesConfigInput {
  @Field(() => Boolean, { nullable: true })
  typeNamesPascalCase?: boolean | null;

  @Field(() => Boolean, { nullable: true })
  fieldNamesCamelCase?: boolean | null;

  @Field(() => Boolean, { nullable: true })
  enumValuesScreamingSnake?: boolean | null;

  @Field(() => Boolean, { nullable: true })
  inputTypeSuffix?: boolean | null;

  @Field(() => Boolean, { nullable: true })
  requireDeprecationReason?: boolean | null;

  @Field(() => Boolean, { nullable: true })
  requireDescriptions?: boolean | null;
}

@InputType()
export class GovernancePolicyInput {
  @Field(() => Boolean, { nullable: true })
  requireApprovalForBreaking?: boolean | null;

  @Field(() => Boolean, { nullable: true })
  requireApprovalForDangerous?: boolean | null;

  @Field(() => LintRulesConfigInput, { nullable: true })
  lintRules?: LintRulesConfigInput | null;
}

@InputType()
export class CreateProjectInput {
  @Field()
  name: string;

  @Field(() => String, { nullable: true })
  slug?: string | null;

  @Field(() => SchemaFormat, { nullable: true })
  schemaFormat?: SchemaFormat | null;

  @Field(() => String, { nullable: true })
  description?: string | null;

  @Field(() => String, { nullable: true })
  targetEndpointUrl?: string | null;

  @Field(() => GovernancePolicyInput, { nullable: true })
  governancePolicy?: GovernancePolicyInput | null;
}

@InputType()
export class UpdateProjectInput {
  @Field(() => String, { nullable: true })
  name?: string | null;

  @Field(() => String, { nullable: true })
  description?: string | null;

  @Field(() => String, { nullable: true })
  targetEndpointUrl?: string | null;

  @Field(() => GovernancePolicyInput, { nullable: true })
  governancePolicy?: GovernancePolicyInput | null;
}
