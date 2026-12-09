import {
  ASTNode,
  DirectiveNode,
  getLocation,
  Kind,
  parse,
  Source,
  visit,
} from 'graphql';
import type {
  LintConfig,
  LintDiagnostic,
  LintRuleCode,
  LintSeverity,
} from '../../types';

const PASCAL_CASE = /^[A-Z][a-zA-Z0-9]*$/;
const CAMEL_CASE = /^[a-z][a-zA-Z0-9]*$/;
const SCREAMING_SNAKE = /^[A-Z][A-Z0-9_]*$/;

const DEFAULT_LINT_CONFIG: Required<LintConfig> = {
  typeNamesPascalCase: true,
  fieldNamesCamelCase: true,
  enumValuesScreamingSnake: true,
  inputTypeSuffix: true,
  requireDeprecationReason: true,
  requireDescriptions: false,
};

function makeDiagnostic(
  source: Source,
  node: ASTNode,
  rule: LintRuleCode,
  severity: LintSeverity,
  message: string,
): LintDiagnostic {
  const start = node.loc ? getLocation(source, node.loc.start) : { line: 1, column: 1 };
  const end = node.loc ? getLocation(source, node.loc.end) : start;
  return {
    rule,
    severity,
    message,
    line: start.line,
    column: start.column,
    endLine: end.line,
    endColumn: end.column,
  };
}

function checkDeprecationDirective(
  source: Source,
  directives: readonly DirectiveNode[] | undefined,
  targetLabel: string,
  diagnostics: LintDiagnostic[],
): void {
  if (!directives) return;
  for (const dir of directives) {
    if (dir.name.value !== 'deprecated') continue;
    const reasonArg = dir.arguments?.find((a) => a.name.value === 'reason');
    const hasNonEmptyReason =
      reasonArg?.value.kind === Kind.STRING &&
      reasonArg.value.value.trim().length > 0;

    if (!hasNonEmptyReason) {
      diagnostics.push(
        makeDiagnostic(
          source,
          dir,
          'REQUIRE_DEPRECATION_REASON',
          'ERROR',
          `@deprecated on ${targetLabel} must include a non-empty reason string.`,
        ),
      );
    }
  }
}

export function lintGraphQLSchema(
  rawSdl: string,
  config?: LintConfig,
): LintDiagnostic[] {
  const rules: Required<LintConfig> = { ...DEFAULT_LINT_CONFIG, ...config };
  const source = new Source(rawSdl);

  let ast;
  try {
    ast = parse(source);
  } catch {
    // Syntax errors are surfaced by validate()
    return [];
  }

  const diagnostics: LintDiagnostic[] = [];
  const checkTypeName = (node: ASTNode & { name: { value: string }; description?: { value: string } }) => {
    const name = node.name.value;
    if (name.startsWith('__')) return;

    if (rules.typeNamesPascalCase && !PASCAL_CASE.test(name)) {
      diagnostics.push(
        makeDiagnostic(
          source,
          node.name as unknown as ASTNode,
          'TYPE_NAMES_PASCAL_CASE',
          'WARNING',
          `Type "${name}" should use PascalCase.`,
        ),
      );
    }

    if (rules.requireDescriptions && !node.description?.value.trim()) {
      diagnostics.push(
        makeDiagnostic(
          source,
          node.name as unknown as ASTNode,
          'REQUIRE_DESCRIPTIONS',
          'WARNING',
          `Type "${name}" is missing a docstring description.`,
        ),
      );
    }
  };

  visit(ast, {
    ObjectTypeDefinition(node) {
      checkTypeName(node);
      const isRoot =
        node.name.value === 'Query' ||
        node.name.value === 'Mutation' ||
        node.name.value === 'Subscription';

      for (const field of node.fields ?? []) {
        const label = `${node.name.value}.${field.name.value}`;
        if (rules.fieldNamesCamelCase && !CAMEL_CASE.test(field.name.value)) {
          diagnostics.push(
            makeDiagnostic(
              source,
              field.name,
              'FIELD_NAMES_CAMEL_CASE',
              'ERROR',
              `Field "${label}" must use camelCase.`,
            ),
          );
        }
        if (rules.requireDeprecationReason) {
          checkDeprecationDirective(source, field.directives, label, diagnostics);
        }
        if (rules.requireDescriptions && isRoot && !field.description?.value.trim()) {
          diagnostics.push(
            makeDiagnostic(
              source,
              field.name,
              'REQUIRE_DESCRIPTIONS',
              'WARNING',
              `Root field "${label}" is missing a docstring description.`,
            ),
          );
        }
        for (const arg of field.arguments ?? []) {
          if (rules.fieldNamesCamelCase && !CAMEL_CASE.test(arg.name.value)) {
            diagnostics.push(
              makeDiagnostic(
                source,
                arg.name,
                'FIELD_NAMES_CAMEL_CASE',
                'ERROR',
                `Argument "${label}.${arg.name.value}" must use camelCase.`,
              ),
            );
          }
        }
      }
    },

    InterfaceTypeDefinition(node) {
      checkTypeName(node);
      for (const field of node.fields ?? []) {
        const label = `${node.name.value}.${field.name.value}`;
        if (rules.fieldNamesCamelCase && !CAMEL_CASE.test(field.name.value)) {
          diagnostics.push(
            makeDiagnostic(
              source,
              field.name,
              'FIELD_NAMES_CAMEL_CASE',
              'ERROR',
              `Interface field "${label}" must use camelCase.`,
            ),
          );
        }
        if (rules.requireDeprecationReason) {
          checkDeprecationDirective(source, field.directives, label, diagnostics);
        }
      }
    },

    InputObjectTypeDefinition(node) {
      checkTypeName(node);
      if (rules.inputTypeSuffix && !node.name.value.endsWith('Input')) {
        diagnostics.push(
          makeDiagnostic(
            source,
            node.name,
            'INPUT_TYPE_SUFFIX',
            'WARNING',
            `Input type "${node.name.value}" should end with "Input".`,
          ),
        );
      }
      for (const field of node.fields ?? []) {
        const label = `${node.name.value}.${field.name.value}`;
        if (rules.fieldNamesCamelCase && !CAMEL_CASE.test(field.name.value)) {
          diagnostics.push(
            makeDiagnostic(
              source,
              field.name,
              'FIELD_NAMES_CAMEL_CASE',
              'ERROR',
              `Input field "${label}" must use camelCase.`,
            ),
          );
        }
        if (rules.requireDeprecationReason) {
          checkDeprecationDirective(source, field.directives, label, diagnostics);
        }
      }
    },

    EnumTypeDefinition(node) {
      checkTypeName(node);
      for (const val of node.values ?? []) {
        const label = `${node.name.value}.${val.name.value}`;
        if (rules.enumValuesScreamingSnake && !SCREAMING_SNAKE.test(val.name.value)) {
          diagnostics.push(
            makeDiagnostic(
              source,
              val.name,
              'ENUM_VALUES_SCREAMING_SNAKE',
              'WARNING',
              `Enum value "${label}" should use SCREAMING_SNAKE_CASE.`,
            ),
          );
        }
        if (rules.requireDeprecationReason) {
          checkDeprecationDirective(source, val.directives, label, diagnostics);
        }
      }
    },

    UnionTypeDefinition(node) {
      checkTypeName(node);
    },

    ScalarTypeDefinition(node) {
      checkTypeName(node);
    },
  });

  return diagnostics;
}