import { describe, expect, it } from 'vitest';
import { monthKey, nextItemId, parseItemId, reserveId, type ItemCounters } from '@/server/library/item-ids.mjs';

describe('compact item IDs', () => {
  it('uses the UTC year and month, a shared sequence and a monthly reset', () => {
    const counters: ItemCounters = {};
    const november = new Date('2026-11-30T23:59:59Z');
    expect(nextItemId(counters, november, 'article')).toBe('article-1ABaa');
    expect(nextItemId(counters, november, 'book')).toBe('book-1ABab');
    expect(nextItemId(counters, new Date('2026-12-01T00:00:00Z'), 'book')).toBe('book-1ACaa');
    expect(monthKey(new Date('2001-02-01T00:00:00Z'))).toBe('012');
  });

  it('extends the sequence after zz and never reuses a repeated century', () => {
    const counters = { '1AB': 'zz' };
    expect(nextItemId(counters, new Date('2126-11-01T00:00:00Z'), 'book')).toBe('book-1ABaaa');
    expect(nextItemId(counters, new Date('2126-11-01T00:00:00Z'), 'article')).toBe('article-1ABaab');
    reserveId(counters, 'book-1ABzz');
    expect(counters['1AB']).toBe('aab');
    expect(parseItemId('article-1ABaab')).toMatchObject({ month: '1AB', suffix: 'aab' });
    expect(parseItemId('article-old-title-123')).toBeNull();
  });
});
