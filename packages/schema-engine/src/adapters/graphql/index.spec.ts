import { describe, expect, it } from 'vitest';
import { getSchemaAdapter } from '../../index';

const adapter = getSchemaAdapter('GRAPHQL_SDL');

const BASE_SCHEMA = `
"""Represents a fintech payment."""
type Payment implements Node {
  id: ID!
  amountCents: Int!
  currency: String!
  status: PaymentStatus!
  note: String
  tags: [String!]!
  legacyEmail: String @deprecated(reason: "Use customer.email instead")
}

interface Node {
  id: ID!
}

type CardPayment {
  id: ID!
  last4: String!
}

type BankTransfer {
  id: ID!
  iban: String!
}

union PaymentMethod = CardPayment | BankTransfer

enum PaymentStatus {
  PENDING
  SETTLED
  FAILED
}

input CreatePaymentInput {
  amountCents: Int!
  currency: String!
  phone: String
  retries: Int = 3
  labels: [String!]
}

type Query {
  payment(id: ID!, includeDeleted: Boolean = false): Payment
  payments(limit: Int = 20): [Payment!]!
}

type Mutation {
  createPayment(input: CreatePaymentInput!): Payment!
}
`;

describe('GraphQLSchemaAdapter — validate & canonicalize', () => {
  it('validates clean SDL and produces identical SHA-256 regardless of formatting/order', async () => {
    const sdlA = `
      type User { id: ID! email: String! }
      type Query { user(id: ID!): User }
    `;
    const sdlB = `
      type Query {
        user(id: ID!): User
      }
      type User {
        email: String!
        id: ID!
      }
    `;

    expect(adapter.validate(sdlA)).toEqual({ valid: true, errors: [] });
    const a = await adapter.canonicalize(sdlA);
    const b = await adapter.canonicalize(sdlB);
    expect(a.sha256).toBe(b.sha256);
    expect(a.sha256).toHaveLength(64);
  });

  it('reports syntax errors with line & column locations', () => {
    const res = adapter.validate('type Broken {\n  id: ID!\n');
    expect(res.valid).toBe(false);
    expect(res.errors[0]?.line).toBeGreaterThan(0);
    expect(res.errors[0]?.column).toBeGreaterThan(0);
  });

  it('reports semantic validation errors for unknown referenced types', () => {
    const res = adapter.validate('type Query { ghost: DoesNotExist }');
    expect(res.valid).toBe(false);
    expect(res.errors[0]?.message).toContain('DoesNotExist');
  });
});

describe('GraphQLSchemaAdapter — AST Diff Engine (18+ rules & variance)', () => {
  it('treats initial v1 publish (oldContent = null) as SAFE TYPE_ADDED', () => {
    const changes = adapter.diff(null, BASE_SCHEMA);
    expect(changes.length).toBeGreaterThan(0);
    expect(
      changes.every((c) => c.criticality === 'SAFE' && c.code === 'TYPE_ADDED'),
    ).toBe(true);
  });

  it('detects TYPE_REMOVED (BREAKING), TYPE_ADDED (SAFE), and TYPE_KIND_CHANGED (BREAKING)', () => {
    const next = BASE_SCHEMA.replace(
      'type BankTransfer {\n  id: ID!\n  iban: String!\n}',
      '',
    )
      .replace(
        'union PaymentMethod = CardPayment | BankTransfer',
        'union PaymentMethod = CardPayment',
      )
      .replace('type CardPayment {', 'interface CardPayment {')
      .replace('union PaymentMethod = CardPayment', 'type Wallet { id: ID! }');

    const changes = adapter.diff(BASE_SCHEMA, next);
    expect(changes).toContainEqual(
      expect.objectContaining({
        criticality: 'BREAKING',
        code: 'TYPE_REMOVED',
        path: 'BankTransfer',
      }),
    );
    expect(changes).toContainEqual(
      expect.objectContaining({
        criticality: 'BREAKING',
        code: 'TYPE_KIND_CHANGED',
        path: 'CardPayment',
      }),
    );
    expect(changes).toContainEqual(
      expect.objectContaining({
        criticality: 'SAFE',
        code: 'TYPE_ADDED',
        path: 'Wallet',
      }),
    );
  });

  it('enforces COVARIANT output type rules (including nested lists)', () => {
    const next = BASE_SCHEMA.replace('amountCents: Int!', 'amountCents: Int')
      .replace('note: String', 'note: String!')
      .replace('tags: [String!]!', 'tags: [String]!')
      .replace('currency: String!', 'currency: Int!');

    const changes = adapter.diff(BASE_SCHEMA, next);
    expect(changes).toContainEqual(
      expect.objectContaining({
        criticality: 'BREAKING',
        code: 'FIELD_TYPE_CHANGED',
        path: 'Payment.amountCents',
      }),
    );
    expect(changes).toContainEqual(
      expect.objectContaining({
        criticality: 'SAFE',
        code: 'FIELD_TYPE_CHANGED',
        path: 'Payment.note',
      }),
    );
    expect(changes).toContainEqual(
      expect.objectContaining({
        criticality: 'BREAKING',
        code: 'FIELD_TYPE_CHANGED',
        path: 'Payment.tags',
      }),
    );
    expect(changes).toContainEqual(
      expect.objectContaining({
        criticality: 'BREAKING',
        code: 'FIELD_TYPE_CHANGED',
        path: 'Payment.currency',
      }),
    );
  });

  it('enforces CONTRAVARIANT input type rules on input objects & field arguments', () => {
    const next = BASE_SCHEMA.replace(
      'input CreatePaymentInput {\n  amountCents: Int!',
      'input CreatePaymentInput {\n  amountCents: Int',
    )
      .replace('phone: String', 'phone: String!')
      .replace('labels: [String!]', 'labels: [String]')
      .replace('payment(id: ID!,', 'payment(id: ID,');

    const changes = adapter.diff(BASE_SCHEMA, next);
    expect(changes).toContainEqual(
      expect.objectContaining({
        criticality: 'SAFE',
        code: 'INPUT_FIELD_TYPE_CHANGED',
        path: 'CreatePaymentInput.amountCents',
      }),
    );
    expect(changes).toContainEqual(
      expect.objectContaining({
        criticality: 'BREAKING',
        code: 'INPUT_FIELD_TYPE_CHANGED',
        path: 'CreatePaymentInput.phone',
      }),
    );
    expect(changes).toContainEqual(
      expect.objectContaining({
        criticality: 'SAFE',
        code: 'INPUT_FIELD_TYPE_CHANGED',
        path: 'CreatePaymentInput.labels',
      }),
    );
    expect(changes).toContainEqual(
      expect.objectContaining({
        criticality: 'SAFE',
        code: 'FIELD_ARGUMENT_TYPE_CHANGED',
        path: 'Query.payment.id',
      }),
    );
  });

  it('classifies removed/added fields, required vs optional args/input fields, and default changes', () => {
    const next = BASE_SCHEMA.replace(
      '  legacyEmail: String @deprecated(reason: "Use customer.email instead")\n',
      '  receiptUrl: String\n',
    )
      .replace(
        'payment(id: ID!, includeDeleted: Boolean = false): Payment',
        'payment(id: ID!, tenantId: ID!, region: String! = "NG"): Payment',
      )
      .replace(
        'payments(limit: Int = 20): [Payment!]!',
        'payments(limit: Int = 50): [Payment!]!',
      )
      .replace(
        '  retries: Int = 3\n',
        '  retries: Int = 5\n  idempotencyKey: String!\n  memo: String\n',
      )
      .replace('  phone: String\n', '');

    const changes = adapter.diff(BASE_SCHEMA, next);
    expect(changes).toContainEqual(
      expect.objectContaining({
        criticality: 'BREAKING',
        code: 'FIELD_REMOVED',
        path: 'Payment.legacyEmail',
      }),
    );
    expect(changes).toContainEqual(
      expect.objectContaining({
        criticality: 'SAFE',
        code: 'FIELD_ADDED',
        path: 'Payment.receiptUrl',
      }),
    );
    expect(changes).toContainEqual(
      expect.objectContaining({
        criticality: 'BREAKING',
        code: 'FIELD_ARGUMENT_REMOVED',
        path: 'Query.payment.includeDeleted',
      }),
    );
    expect(changes).toContainEqual(
      expect.objectContaining({
        criticality: 'BREAKING',
        code: 'FIELD_ARGUMENT_ADDED_REQUIRED',
        path: 'Query.payment.tenantId',
      }),
    );
    expect(changes).toContainEqual(
      expect.objectContaining({
        criticality: 'SAFE',
        code: 'FIELD_ARGUMENT_ADDED_OPTIONAL',
        path: 'Query.payment.region',
      }),
    );
    expect(changes).toContainEqual(
      expect.objectContaining({
        criticality: 'DANGEROUS',
        code: 'FIELD_ARGUMENT_DEFAULT_CHANGED',
        path: 'Query.payments.limit',
      }),
    );
    expect(changes).toContainEqual(
      expect.objectContaining({
        criticality: 'BREAKING',
        code: 'INPUT_FIELD_REMOVED',
        path: 'CreatePaymentInput.phone',
      }),
    );
    expect(changes).toContainEqual(
      expect.objectContaining({
        criticality: 'BREAKING',
        code: 'INPUT_FIELD_ADDED_REQUIRED',
        path: 'CreatePaymentInput.idempotencyKey',
      }),
    );
    expect(changes).toContainEqual(
      expect.objectContaining({
        criticality: 'SAFE',
        code: 'INPUT_FIELD_ADDED_OPTIONAL',
        path: 'CreatePaymentInput.memo',
      }),
    );
    expect(changes).toContainEqual(
      expect.objectContaining({
        criticality: 'DANGEROUS',
        code: 'INPUT_FIELD_DEFAULT_CHANGED',
        path: 'CreatePaymentInput.retries',
      }),
    );
  });

  it('classifies enum, union, interface, deprecation, and description changes', () => {
    const next = BASE_SCHEMA.replace('  FAILED\n}', '  REFUNDED\n}')
      .replace(
        'union PaymentMethod = CardPayment | BankTransfer',
        'type Wallet { id: ID! }\nunion PaymentMethod = CardPayment | Wallet',
      )
      .replace('type Payment implements Node {', 'type Payment {')
      .replace(
        '  note: String',
        '  note: String @deprecated(reason: "Replaced by memo")',
      )
      .replace(
        '  legacyEmail: String @deprecated(reason: "Use customer.email instead")',
        '  legacyEmail: String',
      )
      .replace(
        '"""Represents a fintech payment."""',
        '"""Represents a settled or pending payment."""',
      );

    const changes = adapter.diff(BASE_SCHEMA, next);
    expect(changes).toContainEqual(
      expect.objectContaining({
        criticality: 'BREAKING',
        code: 'ENUM_VALUE_REMOVED',
        path: 'PaymentStatus.FAILED',
      }),
    );
    expect(changes).toContainEqual(
      expect.objectContaining({
        criticality: 'DANGEROUS',
        code: 'ENUM_VALUE_ADDED',
        path: 'PaymentStatus.REFUNDED',
      }),
    );
    expect(changes).toContainEqual(
      expect.objectContaining({
        criticality: 'BREAKING',
        code: 'UNION_MEMBER_REMOVED',
        path: 'PaymentMethod.BankTransfer',
      }),
    );
    expect(changes).toContainEqual(
      expect.objectContaining({
        criticality: 'DANGEROUS',
        code: 'UNION_MEMBER_ADDED',
        path: 'PaymentMethod.Wallet',
      }),
    );
    expect(changes).toContainEqual(
      expect.objectContaining({
        criticality: 'BREAKING',
        code: 'INTERFACE_IMPLEMENTATION_REMOVED',
        path: 'Payment',
      }),
    );
    expect(changes).toContainEqual(
      expect.objectContaining({
        criticality: 'DANGEROUS',
        code: 'FIELD_DEPRECATED',
        path: 'Payment.note',
      }),
    );
    expect(changes).toContainEqual(
      expect.objectContaining({
        criticality: 'SAFE',
        code: 'FIELD_DEPRECATION_REMOVED',
        path: 'Payment.legacyEmail',
      }),
    );
    expect(changes).toContainEqual(
      expect.objectContaining({
        criticality: 'SAFE',
        code: 'DESCRIPTION_CHANGED',
        path: 'Payment',
      }),
    );
  });
});

describe('GraphQLSchemaAdapter — Linter (6 rules + line/column spans)', () => {
  it('flags all 5 default lint rules with exact line numbers', () => {
    const badSdl = [
      'type bad_type {',
      '  BadField(Bad_Arg: String): String @deprecated',
      '}',
      'enum Status {',
      '  notScreaming',
      '}',
      'input CreateOrder {',
      '  order_id: ID!',
      '}',
      'type Query {',
      '  hello: String',
      '}',
    ].join('\n');

    const diags = adapter.lint(badSdl);
    expect(diags).toContainEqual(
      expect.objectContaining({ rule: 'TYPE_NAMES_PASCAL_CASE', line: 1 }),
    );
    expect(diags).toContainEqual(
      expect.objectContaining({ rule: 'FIELD_NAMES_CAMEL_CASE', line: 2 }),
    );
    expect(diags).toContainEqual(
      expect.objectContaining({
        rule: 'REQUIRE_DEPRECATION_REASON',
        severity: 'ERROR',
        line: 2,
      }),
    );
    expect(diags).toContainEqual(
      expect.objectContaining({ rule: 'ENUM_VALUES_SCREAMING_SNAKE', line: 5 }),
    );
    expect(diags).toContainEqual(
      expect.objectContaining({ rule: 'INPUT_TYPE_SUFFIX', line: 7 }),
    );
    expect(diags).toContainEqual(
      expect.objectContaining({ rule: 'FIELD_NAMES_CAMEL_CASE', line: 8 }),
    );
  });

  it('enforces REQUIRE_DESCRIPTIONS only when enabled in config', () => {
    const sdl = 'type Query { ping: String }';
    expect(adapter.lint(sdl)).toHaveLength(0);

    const withDocs = adapter.lint(sdl, { requireDescriptions: true });
    expect(withDocs.some((d) => d.rule === 'REQUIRE_DESCRIPTIONS')).toBe(true);
  });
});

describe('GraphQLSchemaAdapter — Docs Introspector', () => {
  it('extracts sorted DocTree with root types first, args, defaults, and deprecations', () => {
    const docs = adapter.introspect(BASE_SCHEMA);
    expect(docs.format).toBe('GRAPHQL_SDL');
    expect(docs.queryType).toBe('Query');
    expect(docs.mutationType).toBe('Mutation');
    expect(docs.types[0]?.name).toBe('Query');
    expect(docs.types[1]?.name).toBe('Mutation');

    const payment = docs.types.find((t) => t.name === 'Payment');
    expect(payment?.kind).toBe('OBJECT');
    expect(payment?.interfaces).toEqual(['Node']);
    expect(
      payment?.fields?.find((f) => f.name === 'legacyEmail')?.isDeprecated,
    ).toBe(true);

    const union = docs.types.find((t) => t.name === 'PaymentMethod');
    expect(union?.kind).toBe('UNION');
    expect(union?.possibleTypes).toEqual(['CardPayment', 'BankTransfer']);
  });
});
