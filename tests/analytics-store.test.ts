import postgres from 'postgres';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { countryOf, visitorId } from '@/server/analytics/store';

vi.stubEnv('SESSION_SECRET', 'x'.repeat(32));

describe('analytics visitors', () => {
  it('changes a visitor id every month and never contains the address', () => {
    const december = visitorId('203.0.113.9', 'Reader/1', new Date('2026-12-01T00:00:00Z'));
    expect(visitorId('203.0.113.9', 'Reader/1', new Date('2026-12-31T23:59:59Z'))).toBe(december);
    expect(visitorId('203.0.113.9', 'Reader/1', new Date('2027-01-01T00:00:00Z'))).not.toBe(december);
    expect(visitorId('203.0.113.9', 'Reader/2', new Date('2026-12-01T00:00:00Z'))).not.toBe(december);
    expect(december).toMatch(/^[0-9a-f]{32}$/);
    expect(december).not.toContain('203');
  });

  it('finds an approximate country only', async () => {
    expect(await countryOf('8.8.8.8')).toBe('US');
    expect(await countryOf('127.0.0.1')).toBeNull();
    expect(await countryOf(undefined)).toBeNull();
  });
});

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('analytics report (postgres)', () => {
  const sql = postgres(url ?? 'postgres://unused', { max: 1, onnotice: () => {} });
  const load = async () => {
    process.env.DATABASE_URL = url;
    return import('@/server/analytics/store');
  };
  beforeEach(async () => { await sql`truncate analytics_events`; });
  afterAll(async () => { await sql.end(); });

  it('counts visitors, visits, pages, referrers, countries, links and direct entries', async () => {
    const { analyticsReport, recordEvent } = await load();
    const searcher = { ip: '8.8.8.8', userAgent: 'Reader/1' };
    await recordEvent({ kind: 'pageview', path: '/', referrer: 'search.example' }, searcher);
    await recordEvent({ kind: 'pageview', path: '/books' }, searcher);
    await recordEvent({ kind: 'link', path: '/books', target: 'outside.example' }, searcher);
    await recordEvent({ kind: 'pageview', path: '/' }, { ip: '81.2.69.142', userAgent: 'Reader/2' });
    await sql`update analytics_events set created_at = now() - interval '2 hours' where visitor = ${visitorId('81.2.69.142', 'Reader/2')}`;
    await recordEvent({ kind: 'pageview', path: '/' }, { ip: '81.2.69.142', userAgent: 'Reader/2' });
    await recordEvent({ kind: 'pageview', path: '/' }, { ip: '127.0.0.1', userAgent: 'Reader/3' });
    await sql`insert into analytics_events (kind, visitor, visit, path, created_at)
      values ('pageview', 'old', gen_random_uuid(), '/old', now() - interval '40 days')`;

    const report = await analyticsReport(30);
    expect(report.stats).toEqual({ visitors: 3, visits: 4, pageviews: 5 });
    expect(report.path).toEqual([{ x: '/', y: 3 }, { x: '/books', y: 1 }]);
    expect(report.referrer).toEqual([{ x: 'search.example', y: 1 }]);
    expect(report.country).toEqual([{ x: 'GB', y: 1 }, { x: 'US', y: 1 }]);
    expect(report.event).toEqual([{ x: 'outside.example', y: 1 }]);
    expect(report.direct).toBe(2);
  });
});
