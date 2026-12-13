import type { ApolloServerPlugin } from "@apollo/server";
import {
  DocumentNode,
  FieldNode,
  FragmentDefinitionNode,
  getOperationAST,
  Kind,
  SelectionSetNode,
} from "graphql";
import { DomainError } from "../common/errors/domain.error";
import {
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
} from "../common/pagination/cursor.util";

export const MAX_QUERY_COMPLEXITY = 1000;

const CONNECTION_OR_LIST_FIELDS = new Set([
  "projects",
  "members",
  "apiKeys",
  "projectApiKeys",
  "myOrganizations",
  "auditLogs",
  "organizationAuditLogs",
  "projectAuditLogs",
  "versions",
  "schemaVersions",
  "proposals",
  "reviews",
  "changes",
  "webhookEndpoints",
  "webhookDeliveries",
  "attempts",
]);

function resolveNumericArg(
  field: FieldNode,
  argName: string,
  variables?: Record<string, unknown>,
): number | undefined {
  const arg = field.arguments?.find((a) => a.name.value === argName);
  if (!arg) return undefined;

  if (arg.value.kind === Kind.INT) {
    const parsed = parseInt(arg.value.value, 10);
    return Number.isFinite(parsed) ? parsed : undefined;
  }

  if (arg.value.kind === Kind.VARIABLE && variables) {
    const val = variables[arg.value.name.value];
    if (typeof val === "number" && Number.isFinite(val)) {
      return val;
    }
  }

  return undefined;
}

function estimateSelectionSetComplexity(
  selectionSet: SelectionSetNode,
  fragments: Map<string, FragmentDefinitionNode>,
  variables: Record<string, unknown> | undefined,
  visitedFragments: Set<string>,
): number {
  let total = 0;

  for (const selection of selectionSet.selections) {
    if (selection.kind === Kind.FIELD) {
      const name = selection.name.value;
      if (name.startsWith("__")) continue;

      if (!selection.selectionSet) {
        total += 1;
        continue;
      }

      const childComplexity = estimateSelectionSetComplexity(
        selection.selectionSet,
        fragments,
        variables,
        visitedFragments,
      );

      const firstArg = resolveNumericArg(selection, "first", variables);
      let multiplier = 1;
      if (firstArg !== undefined) {
        multiplier = Math.max(1, Math.min(firstArg, MAX_PAGE_SIZE));
      } else if (CONNECTION_OR_LIST_FIELDS.has(name)) {
        multiplier = DEFAULT_PAGE_SIZE;
      }

      total += 1 + childComplexity * multiplier;
    } else if (selection.kind === Kind.INLINE_FRAGMENT) {
      total += estimateSelectionSetComplexity(
        selection.selectionSet,
        fragments,
        variables,
        visitedFragments,
      );
    } else if (selection.kind === Kind.FRAGMENT_SPREAD) {
      const name = selection.name.value;
      if (visitedFragments.has(name)) continue;
      const fragment = fragments.get(name);
      if (fragment) {
        const nextVisited = new Set(visitedFragments);
        nextVisited.add(name);
        total += estimateSelectionSetComplexity(
          fragment.selectionSet,
          fragments,
          variables,
          nextVisited,
        );
      }
    }
  }

  return total;
}

export function calculateQueryComplexity(
  document: DocumentNode,
  operationName?: string | null,
  variables?: Record<string, unknown>,
): number {
  const operation = getOperationAST(document, operationName);
  if (!operation) return 0;

  const fragments = new Map<string, FragmentDefinitionNode>();
  for (const def of document.definitions) {
    if (def.kind === Kind.FRAGMENT_DEFINITION) {
      fragments.set(def.name.value, def);
    }
  }

  return estimateSelectionSetComplexity(
    operation.selectionSet,
    fragments,
    variables,
    new Set(),
  );
}

export function createComplexityPlugin(
  maxComplexity = MAX_QUERY_COMPLEXITY,
): ApolloServerPlugin {
  return {
    async requestDidStart() {
      return {
        async didResolveOperation({ request, document }) {
          const complexity = calculateQueryComplexity(
            document,
            request.operationName,
            request.variables as Record<string, unknown> | undefined,
          );
          if (complexity > maxComplexity) {
            throw new DomainError(
              "QUERY_COMPLEXITY_EXCEEDED",
              `Query complexity of ${complexity} exceeds maximum allowed complexity of ${maxComplexity}`,
              { complexity, maxComplexity },
            );
          }
        },
      };
    },
  };
}
