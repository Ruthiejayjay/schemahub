import { describe, expect, it } from 'vitest';
import { getSchemaAdapter } from '../../index';

describe('GraphQLSchemaAdapter scaffold', () => {
  it('validates and canonicalizes equivalent SDL to identical SHA-256', async () => {
    const adapter = getSchemaAdapter('GRAPHQL_SDL');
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

    expect(adapter.validate(sdlA).valid).toBe(true);
    const a = await adapter.canonicalize(sdlA);
    const b = await adapter.canonicalize(sdlB);
    expect(a.sha256).toBe(b.sha256);
    expect(a.sha256).toHaveLength(64);
  });
});
