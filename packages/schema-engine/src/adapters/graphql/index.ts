import {
  buildASTSchema,
  lexicographicSortSchema,
  parse,
  printSchema,
  validateSchema,
} from 'graphql';
import type {
  CanonicalResult,
  DocTree,
  LintConfig,
  LintDiagnostic,
  SchemaAdapter,
  SchemaChangeRecord,
  ValidationResult,
} from '../../types';

async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * GraphQL SDL adapter (v1).
 * Uses Web Crypto SHA-256 so it works identically in Node.js (NestJS) and browsers (Next.js).
 */
export class GraphQLSchemaAdapter implements SchemaAdapter {
  readonly format = 'GRAPHQL_SDL' as const;

  validate(rawContent: string): ValidationResult {
    try {
      const ast = parse(rawContent);
      const schema = buildASTSchema(ast, { assumeValidSDL: true });
      const errors = validateSchema(schema);
      if (errors.length > 0) {
        return {
          valid: false,
          errors: errors.map((err) => ({
            message: err.message,
            line: err.locations?.[0]?.line,
            column: err.locations?.[0]?.column,
          })),
        };
      }
      return { valid: true, errors: [] };
    } catch (err) {
      const gqlErr = err as {
        message?: string;
        locations?: Array<{ line: number; column: number }>;
      };
      return {
        valid: false,
        errors: [
          {
            message: gqlErr.message ?? 'Invalid GraphQL SDL',
            line: gqlErr.locations?.[0]?.line,
            column: gqlErr.locations?.[0]?.column,
          },
        ],
      };
    }
  }

  async canonicalize(rawContent: string): Promise<CanonicalResult> {
    const ast = parse(rawContent);
    const schema = buildASTSchema(ast);
    const sorted = lexicographicSortSchema(schema);
    const canonicalContent = printSchema(sorted).trim();
    const sha256 = await sha256Hex(canonicalContent);
    return { canonicalContent, sha256 };
  }

  lint(_rawContent: string, _config?: LintConfig): LintDiagnostic[] {
    // Full 6-rule AST linter will be implemented in Milestone 1 (Days 1-2).
    return [];
  }

  diff(_oldContent: string | null, _newContent: string): SchemaChangeRecord[] {
    // Full 18-rule covariance/contravariance AST diff engine will be implemented in Milestone 1.
    return [];
  }

  introspect(_rawContent: string): DocTree {
    // Full GraphQL doc-tree extractor will be implemented in Milestone 1.
    return { format: this.format, types: [] };
  }
}
