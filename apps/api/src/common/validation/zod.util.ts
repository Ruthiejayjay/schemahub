import { ZodSchema } from 'zod';
import { DomainError } from '../errors/domain.error';

export const SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function assertUuid(value: string, label = 'ID'): string {
  if (typeof value !== 'string' || !UUID_REGEX.test(value)) {
    throw new DomainError('BAD_USER_INPUT', `Invalid ${label} format`);
  }
  return value;
}

export function parseWithZod<T>(schema: ZodSchema<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    const fieldErrors: Record<string, string[]> = {};
    for (const issue of result.error.issues) {
      const path = issue.path.join('.') || '_root';
      fieldErrors[path] = fieldErrors[path] ?? [];
      fieldErrors[path].push(issue.message);
    }
    throw new DomainError(
      'BAD_USER_INPUT',
      result.error.issues[0]?.message ?? 'Invalid input',
      { fieldErrors },
    );
  }
  return result.data;
}

export function slugify(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}
