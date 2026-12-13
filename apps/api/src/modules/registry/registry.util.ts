import { ChangeCriticality, SchemaFormat } from '@prisma/client';
import {
  getSchemaAdapter,
  type LintDiagnostic,
  type SchemaAdapter,
  type SchemaChangeRecord,
} from '@schemahub/schema-engine';
import { DomainError } from '../../common/errors/domain.error';
import { LintSeverityEnum } from '../../graphql/enums';
import type { GovernancePolicyData } from '../projects/governance-policy.util';

export const MAX_SDL_BYTES = 2 * 1024 * 1024; // 2 MB
export const GIT_SHA_REGEX = /^[0-9a-f]{7,40}$/i;

export interface ChangeSummaryData {
  breaking: number;
  dangerous: number;
  safe: number;
}

export interface PolicyGateResult {
  requiresApproval: boolean;
  reason: 'BREAKING_CHANGE' | 'DANGEROUS_CHANGE' | null;
}

export interface NormalizedLintDiagnostic {
  rule: string;
  severity: LintSeverityEnum;
  message: string;
  line: number;
  column: number;
  endLine?: number | null;
  endColumn?: number | null;
}

export function getAdapterOrThrow(format: SchemaFormat): SchemaAdapter {
  try {
    return getSchemaAdapter(format);
  } catch (err) {
    throw new DomainError(
      'BAD_USER_INPUT',
      err instanceof Error
        ? err.message
        : `Schema format "${format}" is not supported`,
    );
  }
}

export function summarizeChanges(
  changes: ReadonlyArray<{ criticality: ChangeCriticality | string }>,
): ChangeSummaryData {
  let breaking = 0;
  let dangerous = 0;
  let safe = 0;

  for (const change of changes) {
    if (change.criticality === ChangeCriticality.BREAKING) {
      breaking += 1;
    } else if (change.criticality === ChangeCriticality.DANGEROUS) {
      dangerous += 1;
    } else {
      safe += 1;
    }
  }

  return { breaking, dangerous, safe };
}

export function evaluatePolicyGate(
  summary: ChangeSummaryData,
  policy: GovernancePolicyData,
): PolicyGateResult {
  if (summary.breaking > 0 && policy.requireApprovalForBreaking) {
    return { requiresApproval: true, reason: 'BREAKING_CHANGE' };
  }
  if (summary.dangerous > 0 && policy.requireApprovalForDangerous) {
    return { requiresApproval: true, reason: 'DANGEROUS_CHANGE' };
  }
  return { requiresApproval: false, reason: null };
}

export function mapEngineLintDiagnostics(
  diagnostics: readonly LintDiagnostic[],
): NormalizedLintDiagnostic[] {
  return diagnostics.map((d) => ({
    rule: d.rule,
    severity:
      d.severity === 'ERROR'
        ? LintSeverityEnum.ERROR
        : LintSeverityEnum.WARNING,
    message: d.message,
    line: d.line,
    column: d.column,
    endLine: d.endLine ?? null,
    endColumn: d.endColumn ?? null,
  }));
}

export function normalizeStoredLintDiagnostics(
  raw: unknown,
): NormalizedLintDiagnostic[] {
  if (!Array.isArray(raw)) return [];
  const result: NormalizedLintDiagnostic[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    if (typeof obj.rule !== 'string' || typeof obj.message !== 'string') {
      continue;
    }
    result.push({
      rule: obj.rule,
      severity:
        obj.severity === 'ERROR'
          ? LintSeverityEnum.ERROR
          : LintSeverityEnum.WARNING,
      message: obj.message,
      line: typeof obj.line === 'number' ? obj.line : 1,
      column: typeof obj.column === 'number' ? obj.column : 1,
      endLine: typeof obj.endLine === 'number' ? obj.endLine : null,
      endColumn: typeof obj.endColumn === 'number' ? obj.endColumn : null,
    });
  }
  return result;
}

export function mapChangeCriticality(
  criticality: SchemaChangeRecord['criticality'],
): ChangeCriticality {
  switch (criticality) {
    case 'BREAKING':
      return ChangeCriticality.BREAKING;
    case 'DANGEROUS':
      return ChangeCriticality.DANGEROUS;
    default:
      return ChangeCriticality.SAFE;
  }
}