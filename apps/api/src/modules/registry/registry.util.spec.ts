import { ChangeCriticality, SchemaFormat } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { DomainError } from "../../common/errors/domain.error";
import { parseWithZod } from "../../common/validation/zod.util";
import { LintSeverityEnum } from "../../graphql/enums";
import { DEFAULT_GOVERNANCE_POLICY } from "../projects/governance-policy.util";
import {
  checkSchemaInputSchema,
  publishSchemaInputSchema,
} from "./registry.service";
import {
  evaluatePolicyGate,
  getAdapterOrThrow,
  mapEngineLintDiagnostics,
  normalizeStoredLintDiagnostics,
  summarizeChanges,
} from "./registry.util";

describe("registry.util & validation schemas", () => {
  it("summarizes breaking, dangerous, and safe changes accurately", () => {
    const summary = summarizeChanges([
      { criticality: ChangeCriticality.BREAKING },
      { criticality: ChangeCriticality.BREAKING },
      { criticality: ChangeCriticality.DANGEROUS },
      { criticality: ChangeCriticality.SAFE },
      { criticality: ChangeCriticality.SAFE },
      { criticality: ChangeCriticality.SAFE },
    ]);
    expect(summary).toEqual({ breaking: 2, dangerous: 1, safe: 3 });
  });

  it("evaluates breaking and dangerous approval policy gates", () => {
    expect(
      evaluatePolicyGate(
        { breaking: 0, dangerous: 1, safe: 2 },
        DEFAULT_GOVERNANCE_POLICY,
      ),
    ).toEqual({ requiresApproval: false, reason: null });

    expect(
      evaluatePolicyGate(
        { breaking: 1, dangerous: 0, safe: 0 },
        DEFAULT_GOVERNANCE_POLICY,
      ),
    ).toEqual({ requiresApproval: true, reason: "BREAKING_CHANGE" });

    expect(
      evaluatePolicyGate(
        { breaking: 0, dangerous: 1, safe: 0 },
        {
          ...DEFAULT_GOVERNANCE_POLICY,
          requireApprovalForDangerous: true,
        },
      ),
    ).toEqual({ requiresApproval: true, reason: "DANGEROUS_CHANGE" });

    expect(
      evaluatePolicyGate(
        { breaking: 2, dangerous: 1, safe: 0 },
        {
          ...DEFAULT_GOVERNANCE_POLICY,
          requireApprovalForBreaking: false,
          requireApprovalForDangerous: false,
        },
      ),
    ).toEqual({ requiresApproval: false, reason: null });
  });

  it("resolves GRAPHQL_SDL adapter and rejects unsupported schema formats with BAD_USER_INPUT", () => {
    const adapter = getAdapterOrThrow(SchemaFormat.GRAPHQL_SDL);
    expect(adapter.format).toBe("GRAPHQL_SDL");

    expect(() => getAdapterOrThrow(SchemaFormat.OPENAPI_3)).toThrow(
      DomainError,
    );
    try {
      getAdapterOrThrow(SchemaFormat.OPENAPI_3);
    } catch (err) {
      expect((err as DomainError).code).toBe("BAD_USER_INPUT");
    }
  });

  it("maps engine lint diagnostics and defensively normalizes stored JSONB diagnostics", () => {
    const mapped = mapEngineLintDiagnostics([
      {
        rule: "FIELD_NAMES_CAMEL_CASE",
        severity: "ERROR",
        message: "Must be camelCase",
        line: 3,
        column: 5,
        endLine: 3,
        endColumn: 12,
      },
    ]);
    expect(mapped[0].severity).toBe(LintSeverityEnum.ERROR);
    expect(mapped[0].endColumn).toBe(12);

    expect(normalizeStoredLintDiagnostics(null)).toEqual([]);
    expect(
      normalizeStoredLintDiagnostics([
        "bad-item",
        { rule: "INPUT_TYPE_SUFFIX", severity: "WARNING", message: "Suffix" },
      ]),
    ).toEqual([
      {
        rule: "INPUT_TYPE_SUFFIX",
        severity: LintSeverityEnum.WARNING,
        message: "Suffix",
        line: 1,
        column: 1,
        endLine: null,
        endColumn: null,
      },
    ]);
  });

  it("validates SDL and gitSha input schemas cleanly", () => {
    expect(() => parseWithZod(checkSchemaInputSchema, { sdl: "   " })).toThrow(
      DomainError,
    );

    expect(() =>
      parseWithZod(publishSchemaInputSchema, {
        sdl: "type Query { ping: String }",
        gitSha: "not-hex!",
      }),
    ).toThrow(DomainError);

    const valid = parseWithZod(publishSchemaInputSchema, {
      sdl: "type Query { ping: String }",
      commitMessage: "Initial schema",
      gitSha: "a1b2c3d4",
    });
    expect(valid.gitSha).toBe("a1b2c3d4");
    expect(valid.commitMessage).toBe("Initial schema");
  });
});
