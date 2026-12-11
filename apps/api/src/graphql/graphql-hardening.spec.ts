import { ConfigService } from "@nestjs/config";
import { OrgRole } from "@prisma/client";
import { buildSchema, parse, validate } from "graphql";
import { describe, expect, it } from "vitest";
import { hasRequiredOrgRole } from "../common/auth/auth.types";
import { DomainError } from "../common/errors/domain.error";
import { assertUuid } from "../common/validation/zod.util";
import { AuthService } from "../modules/auth/auth.service";
import {
  DEFAULT_GOVERNANCE_POLICY,
  mergeGovernancePolicy,
  normalizeGovernancePolicy,
} from "../modules/projects/governance-policy.util";
import type { PrismaService } from "../prisma/prisma.service";
import {
  calculateQueryComplexity,
  MAX_QUERY_COMPLEXITY,
} from "./complexity.plugin";
import { createDepthLimitRule, MAX_QUERY_DEPTH } from "./depth-limit.rule";
import { formatGraphQLError } from "./format-error";

const testSchema = buildSchema(`
  type Query {
    node: Node
    projects(first: Int): ProjectConnection
  }
  type Node {
    id: ID!
    child: Node
  }
  type ProjectConnection {
    edges: [ProjectEdge!]!
  }
  type ProjectEdge {
    cursor: String!
    node: ProjectNode!
  }
  type ProjectNode {
    id: ID!
    name: String!
    versions(first: Int): VersionConnection
  }
  type VersionConnection {
    edges: [VersionEdge!]!
  }
  type VersionEdge {
    cursor: String!
    node: VersionNode!
  }
  type VersionNode {
    id: ID!
    sdl: String!
  }
`);

describe("GraphQL depth limit, complexity, and error formatting", () => {
  it("allows queries up to depth 8 and rejects depth 9", () => {
    const depth8 = parse(`
      query {
        node { child { child { child { child { child { child { id } } } } } } }
      }
    `);
    expect(
      validate(testSchema, depth8, [createDepthLimitRule(MAX_QUERY_DEPTH)]),
    ).toHaveLength(0);

    const depth9 = parse(`
      query {
        node { child { child { child { child { child { child { child { id } } } } } } } }
      }
    `);
    const errors = validate(testSchema, depth9, [
      createDepthLimitRule(MAX_QUERY_DEPTH),
    ]);
    expect(errors).toHaveLength(1);
    expect(errors[0].extensions?.code).toBe("QUERY_DEPTH_EXCEEDED");
  });

  it("ignores __schema introspection fields and terminates on cyclic fragments", () => {
    const introspection = parse(`
      query {
        __schema { types { name fields { name type { name ofType { name ofType { name ofType { name } } } } } } }
      }
    `);
    expect(
      validate(testSchema, introspection, [
        createDepthLimitRule(MAX_QUERY_DEPTH),
      ]),
    ).toHaveLength(0);

    const cyclic = parse(`
      query { node { ...A } }
      fragment A on Node { id child { ...B } }
      fragment B on Node { child { ...A } }
    `);
    expect(() =>
      validate(testSchema, cyclic, [createDepthLimitRule(MAX_QUERY_DEPTH)]),
    ).not.toThrow();
  });

  it("computes complexity using literal and variable first multipliers", () => {
    const cheap = parse(`query { node { id } }`);
    expect(calculateQueryComplexity(cheap)).toBeLessThan(10);

    const expensive = parse(`
      query ($p: Int, $v: Int) {
        projects(first: $p) {
          edges {
            node {
              id
              versions(first: $v) {
                edges { node { id sdl } }
              }
            }
          }
        }
      }
    `);
    const score = calculateQueryComplexity(expensive, null, { p: 50, v: 50 });
    expect(score).toBeGreaterThan(MAX_QUERY_COMPLEXITY);
  });

  it("passes safe DomainError codes and masks unknown internal errors", () => {
    const domainErr = new DomainError("FORBIDDEN", "Admin required", {
      requiredRole: "ADMIN",
    });
    const formattedDomain = formatGraphQLError({
      message: domainErr.message,
      extensions: domainErr.extensions,
    });
    expect(formattedDomain.message).toBe("Admin required");
    expect(formattedDomain.extensions?.code).toBe("FORBIDDEN");
    expect(formattedDomain.extensions?.details).toEqual({
      requiredRole: "ADMIN",
    });

    const formattedPrisma = formatGraphQLError({
      message: 'PrismaClientKnownRequestError: relation "users" does not exist',
      extensions: { code: "INTERNAL_SERVER_ERROR", stacktrace: ["secret"] },
    });
    expect(formattedPrisma.message).toBe(
      "An unexpected internal error occurred",
    );
    expect(formattedPrisma.extensions).toEqual({
      code: "INTERNAL_SERVER_ERROR",
    });
  });

  it("enforces OrgRole hierarchy (OWNER > ADMIN > MEMBER > VIEWER)", () => {
    expect(hasRequiredOrgRole(OrgRole.OWNER, OrgRole.OWNER)).toBe(true);
    expect(hasRequiredOrgRole(OrgRole.ADMIN, OrgRole.OWNER)).toBe(false);
    expect(hasRequiredOrgRole(OrgRole.ADMIN, OrgRole.ADMIN)).toBe(true);
    expect(hasRequiredOrgRole(OrgRole.MEMBER, OrgRole.ADMIN)).toBe(false);
    expect(hasRequiredOrgRole(OrgRole.MEMBER, OrgRole.VIEWER)).toBe(true);
    expect(hasRequiredOrgRole(OrgRole.VIEWER, OrgRole.MEMBER)).toBe(false);
    expect(hasRequiredOrgRole(null, OrgRole.VIEWER)).toBe(false);
  });

  it("normalizes and merges project governance policy with defaults", () => {
    expect(normalizeGovernancePolicy({})).toEqual(DEFAULT_GOVERNANCE_POLICY);

    const merged = mergeGovernancePolicy(DEFAULT_GOVERNANCE_POLICY, {
      requireApprovalForDangerous: true,
      lintRules: { requireDescriptions: true },
    });
    expect(merged.requireApprovalForBreaking).toBe(true);
    expect(merged.requireApprovalForDangerous).toBe(true);
    expect(merged.lintRules.requireDescriptions).toBe(true);
    expect(merged.lintRules.fieldNamesCamelCase).toBe(true);
  });

  it("validates UUID inputs and rejects malformed IDs with BAD_USER_INPUT", () => {
    const validId = "01950000-0000-7000-8000-000000000001";
    expect(assertUuid(validId, "projectId")).toBe(validId);

    expect(() => assertUuid("not-a-uuid", "projectId")).toThrow(DomainError);
    try {
      assertUuid("12345", "projectId");
    } catch (err) {
      expect((err as DomainError).code).toBe("BAD_USER_INPUT");
    }
  });

  it("fails fast in production when JWT_ACCESS_SECRET is missing or too short", () => {
    const fakePrisma = {} as PrismaService;
    const makeConfig = (values: Record<string, string | undefined>) =>
      ({
        get: (key: string) => values[key],
      }) as unknown as ConfigService;

    expect(
      () => new AuthService(fakePrisma, makeConfig({ NODE_ENV: "production" })),
    ).toThrow(/JWT_ACCESS_SECRET/);
    expect(
      () =>
        new AuthService(
          fakePrisma,
          makeConfig({ NODE_ENV: "production", JWT_ACCESS_SECRET: "short" }),
        ),
    ).toThrow(/JWT_ACCESS_SECRET/);
    expect(
      () =>
        new AuthService(
          fakePrisma,
          makeConfig({
            NODE_ENV: "production",
            JWT_ACCESS_SECRET: "a".repeat(32),
          }),
        ),
    ).not.toThrow();
  });
});

