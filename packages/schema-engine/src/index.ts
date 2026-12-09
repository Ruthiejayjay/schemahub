import { GraphQLSchemaAdapter } from './adapters/graphql';
import { registerSchemaAdapter } from './registry';

export * from './types';
export * from './registry';
export { GraphQLSchemaAdapter } from './adapters/graphql';

// Register v1 GraphQL SDL adapter by default
registerSchemaAdapter(new GraphQLSchemaAdapter());
