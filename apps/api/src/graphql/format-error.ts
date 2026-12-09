import type { GraphQLFormattedError } from 'graphql';

const SAFE_ERROR_CODES = new Set([
  'UNAUTHENTICATED',
  'FORBIDDEN',
  'NOT_FOUND',
  'CONFLICT',
  'BAD_USER_INPUT',
  'SCHEMA_SYNTAX_ERROR',
  'BREAKING_CHANGE_REQUIRES_APPROVAL',
  'NO_CHANGES_DETECTED',
  'PROPOSAL_STALE',
  'RATE_LIMITED',
  'QUERY_DEPTH_EXCEEDED',
  'QUERY_COMPLEXITY_EXCEEDED',
  'GRAPHQL_PARSE_FAILED',
  'GRAPHQL_VALIDATION_FAILED',
]);

export function formatGraphQLError(
  formattedError: GraphQLFormattedError,
): GraphQLFormattedError {
  const code = formattedError.extensions?.code;

  if (typeof code === 'string' && SAFE_ERROR_CODES.has(code)) {
    const cleanExtensions: Record<string, unknown> = { code };
    if (formattedError.extensions?.details !== undefined) {
      cleanExtensions.details = formattedError.extensions.details;
    }
    if (formattedError.extensions?.httpStatus !== undefined) {
      cleanExtensions.httpStatus = formattedError.extensions.httpStatus;
    }

    return {
      message: formattedError.message,
      locations: formattedError.locations,
      path: formattedError.path,
      extensions: cleanExtensions,
    };
  }

  return {
    message: 'An unexpected internal error occurred',
    locations: formattedError.locations,
    path: formattedError.path,
    extensions: {
      code: 'INTERNAL_SERVER_ERROR',
    },
  };
}
