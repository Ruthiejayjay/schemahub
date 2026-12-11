import type { Prisma } from "@prisma/client";

export interface LintRulesConfigData {
  typeNamesPascalCase: boolean;
  fieldNamesCamelCase: boolean;
  enumValuesScreamingSnake: boolean;
  inputTypeSuffix: boolean;
  requireDeprecationReason: boolean;
  requireDescriptions: boolean;
}

export interface GovernancePolicyData {
  requireApprovalForBreaking: boolean;
  requireApprovalForDangerous: boolean;
  lintRules: LintRulesConfigData;
}

export const DEFAULT_LINT_RULES: LintRulesConfigData = {
  typeNamesPascalCase: true,
  fieldNamesCamelCase: true,
  enumValuesScreamingSnake: true,
  inputTypeSuffix: true,
  requireDeprecationReason: true,
  requireDescriptions: false,
};

export const DEFAULT_GOVERNANCE_POLICY: GovernancePolicyData = {
  requireApprovalForBreaking: true,
  requireApprovalForDangerous: false,
  lintRules: { ...DEFAULT_LINT_RULES },
};

function asRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

function asBool(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

export function normalizeGovernancePolicy(raw: unknown): GovernancePolicyData {
  const obj = asRecord(raw);
  const rules = asRecord(obj.lintRules);

  return {
    requireApprovalForBreaking: asBool(
      obj.requireApprovalForBreaking,
      DEFAULT_GOVERNANCE_POLICY.requireApprovalForBreaking,
    ),
    requireApprovalForDangerous: asBool(
      obj.requireApprovalForDangerous,
      DEFAULT_GOVERNANCE_POLICY.requireApprovalForDangerous,
    ),
    lintRules: {
      typeNamesPascalCase: asBool(
        rules.typeNamesPascalCase,
        DEFAULT_LINT_RULES.typeNamesPascalCase,
      ),
      fieldNamesCamelCase: asBool(
        rules.fieldNamesCamelCase,
        DEFAULT_LINT_RULES.fieldNamesCamelCase,
      ),
      enumValuesScreamingSnake: asBool(
        rules.enumValuesScreamingSnake,
        DEFAULT_LINT_RULES.enumValuesScreamingSnake,
      ),
      inputTypeSuffix: asBool(
        rules.inputTypeSuffix,
        DEFAULT_LINT_RULES.inputTypeSuffix,
      ),
      requireDeprecationReason: asBool(
        rules.requireDeprecationReason,
        DEFAULT_LINT_RULES.requireDeprecationReason,
      ),
      requireDescriptions: asBool(
        rules.requireDescriptions,
        DEFAULT_LINT_RULES.requireDescriptions,
      ),
    },
  };
}

export function mergeGovernancePolicy(
  currentRaw: unknown,
  patch?: {
    requireApprovalForBreaking?: boolean | null;
    requireApprovalForDangerous?: boolean | null;
    lintRules?: Partial<
      Record<keyof LintRulesConfigData, boolean | null>
    > | null;
  } | null,
): GovernancePolicyData {
  const current = normalizeGovernancePolicy(currentRaw);
  if (!patch) return current;

  return {
    requireApprovalForBreaking:
      patch.requireApprovalForBreaking ?? current.requireApprovalForBreaking,
    requireApprovalForDangerous:
      patch.requireApprovalForDangerous ?? current.requireApprovalForDangerous,
    lintRules: {
      typeNamesPascalCase:
        patch.lintRules?.typeNamesPascalCase ??
        current.lintRules.typeNamesPascalCase,
      fieldNamesCamelCase:
        patch.lintRules?.fieldNamesCamelCase ??
        current.lintRules.fieldNamesCamelCase,
      enumValuesScreamingSnake:
        patch.lintRules?.enumValuesScreamingSnake ??
        current.lintRules.enumValuesScreamingSnake,
      inputTypeSuffix:
        patch.lintRules?.inputTypeSuffix ?? current.lintRules.inputTypeSuffix,
      requireDeprecationReason:
        patch.lintRules?.requireDeprecationReason ??
        current.lintRules.requireDeprecationReason,
      requireDescriptions:
        patch.lintRules?.requireDescriptions ??
        current.lintRules.requireDescriptions,
    },
  };
}

export function toPrismaPolicyJson(
  policy: GovernancePolicyData,
): Prisma.InputJsonValue {
  return {
    requireApprovalForBreaking: policy.requireApprovalForBreaking,
    requireApprovalForDangerous: policy.requireApprovalForDangerous,
    lintRules: { ...policy.lintRules },
  };
}
