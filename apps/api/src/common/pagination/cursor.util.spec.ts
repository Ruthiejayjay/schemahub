import { describe, expect, it } from 'vitest';
import { DomainError } from '../errors/domain.error';
import {
  buildConnection,
  decodeCursor,
  DEFAULT_PAGE_SIZE,
  encodeCursor,
  MAX_PAGE_SIZE,
  normalizePageSize,
} from './cursor.util';

describe('cursor.util', () => {
  it('encodes and decodes opaque cursors losslessly', () => {
    const createdAt = new Date('2026-12-11T10:15:30.123Z');
    const id = '01950000-0000-7000-8000-000000000001';
    const cursor = encodeCursor(createdAt, id);

    const decoded = decodeCursor(cursor);
    expect(decoded.createdAt.toISOString()).toBe(createdAt.toISOString());
    expect(decoded.id).toBe(id);
  });

  it('rejects malformed cursors with BAD_USER_INPUT', () => {
    expect(() => decodeCursor('not-valid-base64-json')).toThrow(DomainError);
    try {
      decodeCursor('e30'); // {}
    } catch (err) {
      expect(err).toBeInstanceOf(DomainError);
      expect((err as DomainError).code).toBe('BAD_USER_INPUT');
    }
  });

  it('normalizes and clamps page sizes', () => {
    expect(normalizePageSize(undefined)).toBe(DEFAULT_PAGE_SIZE);
    expect(normalizePageSize(null)).toBe(DEFAULT_PAGE_SIZE);
    expect(normalizePageSize(10)).toBe(10);
    expect(normalizePageSize(500)).toBe(MAX_PAGE_SIZE);
    expect(() => normalizePageSize(0)).toThrow(DomainError);
    expect(() => normalizePageSize(-5)).toThrow(DomainError);
    expect(() => normalizePageSize(2.5)).toThrow(DomainError);
  });

  it('computes hasNextPage and endCursor when rows exceed limit', () => {
    const rows = [
      { id: '3', createdAt: new Date('2026-12-11T03:00:00Z') },
      { id: '2', createdAt: new Date('2026-12-11T02:00:00Z') },
      { id: '1', createdAt: new Date('2026-12-11T01:00:00Z') },
    ];

    const page1 = buildConnection(rows, 2);
    expect(page1.edges).toHaveLength(2);
    expect(page1.pageInfo.hasNextPage).toBe(true);
    expect(page1.pageInfo.endCursor).toBe(
      encodeCursor(rows[1].createdAt, rows[1].id),
    );

    const lastPage = buildConnection(rows.slice(2), 2);
    expect(lastPage.edges).toHaveLength(1);
    expect(lastPage.pageInfo.hasNextPage).toBe(false);
  });
});