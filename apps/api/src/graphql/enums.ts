import { registerEnumType } from "@nestjs/graphql";
import {
  ChangeCriticality,
  DeliveryStatus,
  OrgRole,
  ProposalStatus,
  ReviewDecision,
  SchemaFormat,
} from "@prisma/client";
import { GraphQLScalarType, Kind, ValueNode } from "graphql";

export enum ApiKeyScopeEnum {
  SCHEMA_READ = "schema:read",
  SCHEMA_CHECK = "schema:check",
  SCHEMA_PUBLISH = "schema:publish",
}

export enum LintSeverityEnum {
  ERROR = "ERROR",
  WARNING = "WARNING",
}

let enumsRegistered = false;

export function registerGraphQLEnums(): void {
  if (enumsRegistered) return;
  enumsRegistered = true;

  registerEnumType(OrgRole, {
    name: "OrgRole",
    description: "Organization role (OWNER > ADMIN > MEMBER > VIEWER)",
  });
  registerEnumType(SchemaFormat, {
    name: "SchemaFormat",
    description: "Schema format supported by a project",
  });
  registerEnumType(ProposalStatus, {
    name: "ProposalStatus",
    description: "Lifecycle status of a schema change proposal",
  });
  registerEnumType(ReviewDecision, {
    name: "ReviewDecision",
    description: "Review decision recorded on a schema proposal",
  });
  registerEnumType(ChangeCriticality, {
    name: "ChangeCriticality",
    description: "Severity classification of a detected schema change",
  });
  registerEnumType(DeliveryStatus, {
    name: "DeliveryStatus",
    description: "Webhook delivery execution status",
  });
  registerEnumType(ApiKeyScopeEnum, {
    name: "ApiKeyScope",
    description: "Permission scope granted to a project CI API key",
  });
  registerEnumType(LintSeverityEnum, {
    name: "LintSeverity",
    description: "Severity level for a schema lint diagnostic",
  });
  registerEnumType(WebhookEventTypeEnum, {
    name: "WebhookEventType",
    description: "Event types a webhook endpoint can subscribe to",
  });
}

function parseJsonLiteral(
  ast: ValueNode,
  variables?: Record<string, unknown> | null,
): unknown {
  switch (ast.kind) {
    case Kind.STRING:
    case Kind.BOOLEAN:
      return ast.value;
    case Kind.INT:
      return parseInt(ast.value, 10);
    case Kind.FLOAT:
      return parseFloat(ast.value);
    case Kind.OBJECT: {
      const obj: Record<string, unknown> = {};
      for (const field of ast.fields) {
        obj[field.name.value] = parseJsonLiteral(field.value, variables);
      }
      return obj;
    }
    case Kind.LIST:
      return ast.values.map((v) => parseJsonLiteral(v, variables));
    case Kind.VARIABLE:
      return variables ? variables[ast.name.value] : undefined;
    case Kind.NULL:
      return null;
    default:
      return undefined;
  }
}

export const GraphQLJSONObject = new GraphQLScalarType({
  name: "JSONObject",
  description: "Arbitrary JSON object value",
  serialize: (value: unknown) => value,
  parseValue: (value: unknown) => value,
  parseLiteral: (ast: ValueNode, variables) => parseJsonLiteral(ast, variables),
});

export enum WebhookEventTypeEnum {
  SCHEMA_PUBLISHED = "schema.published",
  SCHEMA_BREAKING_DETECTED = "schema.breaking_detected",
  PROPOSAL_OPENED = "proposal.opened",
  PROPOSAL_UPDATED = "proposal.updated",
  PROPOSAL_MERGED = "proposal.merged",
  PROPOSAL_REJECTED = "proposal.rejected",
}
