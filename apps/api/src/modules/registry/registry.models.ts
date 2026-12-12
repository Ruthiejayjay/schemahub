import { Field, ID, InputType, Int, ObjectType } from '@nestjs/graphql';
import { ChangeCriticality, Prisma } from '@prisma/client';
import { PageInfo } from '../../common/pagination/cursor.util';
import { GraphQLJSONObject, LintSeverityEnum } from '../../graphql/enums';

@ObjectType('ChangeSummary')
export class ChangeSummaryModel {
  @Field(() => Int)
  breaking: number;

  @Field(() => Int)
  dangerous: number;

  @Field(() => Int)
  safe: number;
}

@ObjectType('ValidationError')
export class ValidationErrorModel {
  @Field()
  message: string;

  @Field(() => Int, { nullable: true })
  line?: number | null;

  @Field(() => Int, { nullable: true })
  column?: number | null;
}

@ObjectType('LintDiagnostic')
export class LintDiagnosticModel {
  @Field()
  rule: string;

  @Field(() => LintSeverityEnum)
  severity: LintSeverityEnum;

  @Field()
  message: string;

  @Field(() => Int)
  line: number;

  @Field(() => Int)
  column: number;

  @Field(() => Int, { nullable: true })
  endLine?: number | null;

  @Field(() => Int, { nullable: true })
  endColumn?: number | null;
}

@ObjectType('DiffChangeItem')
export class DiffChangeItemModel {
  @Field(() => ChangeCriticality)
  criticality: ChangeCriticality;

  @Field()
  code: string;

  @Field()
  path: string;

  @Field()
  message: string;

  @Field(() => GraphQLJSONObject)
  meta: Record<string, unknown>;
}

@ObjectType('SchemaChange')
export class SchemaChangeModel {
  @Field(() => ID)
  id: string;

  @Field(() => ID, { nullable: true })
  schemaVersionId: string | null;

  @Field(() => ID, { nullable: true })
  proposalId: string | null;

  @Field(() => ChangeCriticality)
  criticality: ChangeCriticality;

  @Field()
  code: string;

  @Field()
  path: string;

  @Field()
  message: string;

  @Field(() => GraphQLJSONObject)
  meta: Prisma.JsonValue;

  @Field()
  createdAt: Date;
}

@ObjectType('SchemaCheckResult')
export class SchemaCheckResultModel {
  @Field()
  passed: boolean;

  @Field()
  valid: boolean;

  @Field()
  noChanges: boolean;

  @Field()
  requiresApproval: boolean;

  @Field(() => String, { nullable: true })
  canonicalHash: string | null;

  @Field(() => ID, { nullable: true })
  baseVersionId: string | null;

  @Field(() => Int, { nullable: true })
  baseVersionNumber: number | null;

  @Field(() => ChangeSummaryModel)
  summary: ChangeSummaryModel;

  @Field(() => [ValidationErrorModel])
  validationErrors: ValidationErrorModel[];

  @Field(() => [LintDiagnosticModel])
  lintDiagnostics: LintDiagnosticModel[];

  @Field(() => [LintDiagnosticModel])
  lintErrors: LintDiagnosticModel[];

  @Field(() => [LintDiagnosticModel])
  lintWarnings: LintDiagnosticModel[];

  @Field(() => [DiffChangeItemModel])
  changes: DiffChangeItemModel[];
}

@ObjectType('SchemaDiffResult')
export class SchemaDiffResultModel {
  @Field(() => ID, { nullable: true })
  fromVersionId: string | null;

  @Field(() => Int, { nullable: true })
  fromVersionNumber: number | null;

  @Field(() => ID)
  toVersionId: string;

  @Field(() => Int)
  toVersionNumber: number;

  @Field(() => String, { nullable: true })
  fromSdl: string | null;

  @Field()
  toSdl: string;

  @Field(() => ChangeSummaryModel)
  summary: ChangeSummaryModel;

  @Field(() => [DiffChangeItemModel])
  changes: DiffChangeItemModel[];
}

@ObjectType('SchemaVersion')
export class SchemaVersionModel {
  @Field(() => ID)
  id: string;

  @Field(() => ID)
  projectId: string;

  @Field(() => Int)
  versionNumber: number;

  @Field()
  sdl: string;

  @Field()
  sdlHash: string;

  @Field(() => String, { nullable: true })
  commitMessage: string | null;

  @Field(() => String, { nullable: true })
  gitSha: string | null;

  @Field(() => Int)
  breakingCount: number;

  @Field(() => Int)
  dangerousCount: number;

  @Field(() => Int)
  safeCount: number;

  @Field(() => ID, { nullable: true })
  publishedByUserId: string | null;

  @Field(() => ID, { nullable: true })
  publishedByApiKeyId: string | null;

  @Field()
  createdAt: Date;
}

@ObjectType()
export class SchemaVersionEdge {
  @Field()
  cursor: string;

  @Field(() => SchemaVersionModel)
  node: SchemaVersionModel;
}

@ObjectType()
export class SchemaVersionConnection {
  @Field(() => [SchemaVersionEdge])
  edges: SchemaVersionEdge[];

  @Field(() => PageInfo)
  pageInfo: PageInfo;
}

@InputType()
export class CheckSchemaInput {
  @Field()
  sdl: string;
}

@InputType()
export class PublishSchemaInput {
  @Field()
  sdl: string;

  @Field(() => String, { nullable: true })
  commitMessage?: string | null;

  @Field(() => String, { nullable: true })
  gitSha?: string | null;

  @Field(() => Boolean, { nullable: true })
  overrideBreaking?: boolean | null;
}