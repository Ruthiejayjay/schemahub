import { Field, ObjectType } from "@nestjs/graphql";
import { DomainError } from "../errors/domain.error";

export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;

export interface DecodedCursor {
  createdAt: Date;
  id: string;
}

export function encodeCursor(createdAt: Date, id: string): string {
  return Buffer.from(
    JSON.stringify({ t: createdAt.toISOString(), id }),
    "utf8",
  ).toString("base64url");
}

export function decodeCursor(cursor: string): DecodedCursor {
  try {
    const raw = Buffer.from(cursor, "base64url").toString("utf8");
    const parsed = JSON.parse(raw) as { t?: unknown; id?: unknown };
    if (typeof parsed.t !== "string" || typeof parsed.id !== "string") {
      throw new Error("Malformed cursor");
    }
    const createdAt = new Date(parsed.t);
    if (Number.isNaN(createdAt.getTime()) || parsed.id.length === 0) {
      throw new Error("Invalid cursor values");
    }
    return { createdAt, id: parsed.id };
  } catch {
    throw new DomainError("BAD_USER_INPUT", "Invalid pagination cursor");
  }
}

export function normalizePageSize(first?: number | null): number {
  if (first === undefined || first === null) return DEFAULT_PAGE_SIZE;
  if (!Number.isInteger(first) || first < 1) {
    throw new DomainError(
      "BAD_USER_INPUT",
      'Pagination "first" must be a positive integer',
    );
  }
  return Math.min(first, MAX_PAGE_SIZE);
}

export function buildKeysetCursorWhere(after?: string | null) {
  if (!after) return undefined;
  const { createdAt, id } = decodeCursor(after);
  return {
    OR: [{ createdAt: { lt: createdAt } }, { createdAt, id: { lt: id } }],
  };
}

export function buildConnection<T extends { id: string; createdAt: Date }>(
  rows: T[],
  limit: number,
  totalCount?: number,
) {
  const hasNextPage = rows.length > limit;
  const slice = hasNextPage ? rows.slice(0, limit) : rows;
  const edges = slice.map((node) => ({
    cursor: encodeCursor(node.createdAt, node.id),
    node,
  }));

  return {
    edges,
    pageInfo: {
      hasNextPage,
      endCursor: edges.length > 0 ? edges[edges.length - 1].cursor : undefined,
    },
    ...(totalCount !== undefined ? { totalCount } : {}),
  };
}

@ObjectType()
export class PageInfo {
  @Field()
  hasNextPage: boolean;

  @Field(() => String, { nullable: true })
  endCursor?: string;
}
