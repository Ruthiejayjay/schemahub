import {
  ASTNode,
  FragmentDefinitionNode,
  Kind,
  OperationDefinitionNode,
  SelectionSetNode,
  ValidationContext,
  ValidationRule,
} from 'graphql';
import { DomainError } from '../common/errors/domain.error';

export const MAX_QUERY_DEPTH = 8;

function measureSelectionSetDepth(
  selectionSet: SelectionSetNode,
  fragments: Map<string, FragmentDefinitionNode>,
  currentDepth: number,
  visitedFragments: Set<string>,
): number {
  let maxDepth = currentDepth;

  for (const selection of selectionSet.selections) {
    if (selection.kind === Kind.FIELD) {
      if (selection.name.value.startsWith('__')) continue;

      const nextDepth = currentDepth + 1;
      const depth = selection.selectionSet
        ? measureSelectionSetDepth(
            selection.selectionSet,
            fragments,
            nextDepth,
            visitedFragments,
          )
        : nextDepth;

      if (depth > maxDepth) maxDepth = depth;
    } else if (selection.kind === Kind.INLINE_FRAGMENT) {
      const depth = measureSelectionSetDepth(
        selection.selectionSet,
        fragments,
        currentDepth,
        visitedFragments,
      );
      if (depth > maxDepth) maxDepth = depth;
    } else if (selection.kind === Kind.FRAGMENT_SPREAD) {
      const name = selection.name.value;
      if (visitedFragments.has(name)) continue;
      const fragment = fragments.get(name);
      if (fragment) {
        const nextVisited = new Set(visitedFragments);
        nextVisited.add(name);
        const depth = measureSelectionSetDepth(
          fragment.selectionSet,
          fragments,
          currentDepth,
          nextVisited,
        );
        if (depth > maxDepth) maxDepth = depth;
      }
    }
  }

  return maxDepth;
}

export function createDepthLimitRule(
  maxDepth = MAX_QUERY_DEPTH,
): ValidationRule {
  return (context: ValidationContext) => {
    const document = context.getDocument();
    const fragments = new Map<string, FragmentDefinitionNode>();
    const operations: OperationDefinitionNode[] = [];

    for (const def of document.definitions) {
      if (def.kind === Kind.FRAGMENT_DEFINITION) {
        fragments.set(def.name.value, def);
      } else if (def.kind === Kind.OPERATION_DEFINITION) {
        operations.push(def);
      }
    }

    return {
      Document: {
        leave(_node: ASTNode) {
          for (const op of operations) {
            const depth = measureSelectionSetDepth(
              op.selectionSet,
              fragments,
              0,
              new Set(),
            );
            if (depth > maxDepth) {
              context.reportError(
                new DomainError(
                  'QUERY_DEPTH_EXCEEDED',
                  `Query depth of ${depth} exceeds maximum allowed depth of ${maxDepth}`,
                  { depth, maxDepth },
                ),
              );
            }
          }
        },
      },
    };
  };
}
