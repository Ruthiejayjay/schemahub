import { GraphQLError } from "graphql";

export type DomainErrorCode =
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "CONFLICT"
  | "BAD_USER_INPUT"
  | "SCHEMA_SYNTAX_ERROR"
  | "BREAKING_CHANGE_REQUIRES_APPROVAL"
  | "NO_CHANGES_DETECTED"
  | "PROPOSAL_STALE"
  | "RATE_LIMITED"
  | "QUERY_DEPTH_EXCEEDED"
  | "QUERY_COMPLEXITY_EXCEEDED"
  | "INTERNAL_SERVER_ERROR";

const HTTP_STATUS_BY_CODE: Record<DomainErrorCode, number> = {
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  BAD_USER_INPUT: 400,
  SCHEMA_SYNTAX_ERROR: 422,
  BREAKING_CHANGE_REQUIRES_APPROVAL: 403,
  NO_CHANGES_DETECTED: 409,
  PROPOSAL_STALE: 409,
  RATE_LIMITED: 429,
  QUERY_DEPTH_EXCEEDED: 400,
  QUERY_COMPLEXITY_EXCEEDED: 400,
  INTERNAL_SERVER_ERROR: 500,
};

export class DomainError extends GraphQLError {
  public readonly code: DomainErrorCode;
  public readonly httpStatus: number;
  public readonly details?: Record<string, unknown>;

  constructor(
    code: DomainErrorCode,
    message: string,
    details?: Record<string, unknown>,
  ) {
    const httpStatus = HTTP_STATUS_BY_CODE[code] ?? 500;
    super(message, {
      extensions: {
        code,
        httpStatus,
        ...(details ? { details } : {}),
      },
    });
    this.name = "DomainError";
    this.code = code;
    this.httpStatus = httpStatus;
    this.details = details;
  }
}
