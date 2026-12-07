import { createHmac } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { Reader, type CountryResponse } from 'mmdb-lib';
import { db } from '@/server/db/client';
import type { CollectedEvent } from './collection';

const g = globalThis as typeof globalThis & { __goldfishCountries?: Promise<Reader<CountryResponse> | null>; __goldfishAnalyticsPruned?: number };

export async function analyticsEnabled(): Promise<boolean> {
  const [row] = await db()`select value from site_settings where key = 'analytics_enabled'`;
  return row?.value !== '0';
}

// The same reader on the same device and browser gets the same id for one calendar month (UTC), then a new one.
export function visitorId(ip: string, userAgent: string, now = new Date()): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 32) throw new Error('SESSION_SECRET must be 32 or more characters.');
  const month = now.toISOString().slice(0, 7);
  const key = createHmac('sha256', secret).update(`goldfish analytics ${month}`).digest();
  return createHmac('sha256', key).update(`${ip}\n${userAgent}`).digest('hex').slice(0, 32);
}

// IP Geolocation by DB-IP (https://db-ip.com), CC BY 4.0; see vendor/dbip.
function countries(): Promise<Reader<CountryResponse> | null> {
  g.__goldfishCountries ||= readFile(path.join(process.cwd(), 'vendor', 'dbip', 'dbip-country-lite.mmdb.gz'))
    .then((file) => new Reader<CountryResponse>(gunzipSync(file)))
    .catch((error) => {
      console.error('Analytics country lookup is unavailable:', error);
      return null;
    });
  return g.__goldfishCountries;
}

export async function countryOf(ip: string | undefined): Promise<string | null> {
  if (!ip) return null;
  const code = (await countries())?.get(ip)?.country?.iso_code;
  return code && /^[A-Z]{2}$/.test(code) ? code : null;
}

export async function recordEvent(event: CollectedEvent, reader: { ip?: string; userAgent: string }): Promise<void> {
  const sql = db();
  const visitor = visitorId(reader.ip ?? '', reader.userAgent);
  const country = await countryOf(reader.ip);
  // A visit continues while the visitor has been active in the last 30 minutes.
  await sql`insert into analytics_events (kind, visitor, visit, path, referrer, country, target)
    values (${event.kind}, ${visitor}, coalesce((select visit from analytics_events
      where visitor = ${visitor} and created_at > now() - interval '30 minutes'
      order by created_at desc limit 1), gen_random_uuid()),
      ${event.path}, ${event.kind === 'pageview' ? event.referrer ?? null : null}, ${country},
      ${event.kind === 'link' ? event.target : null})`;
  if (Date.now() - (g.__goldfishAnalyticsPruned ?? 0) > 86400000) {
    g.__goldfishAnalyticsPruned = Date.now();
    await sql`delete from analytics_events where created_at < now() - interval '13 months'`;
  }
}

type Row = { x: string; y: number };
export type AnalyticsReport = {
  stats: { visitors: number; visits: number; pageviews: number };
  path: Row[]; referrer: Row[]; country: Row[]; event: Row[]; direct: number;
};

export async function analyticsReport(days: number): Promise<AnalyticsReport> {
  const sql = db();
  const since = new Date(Date.now() - days * 86400000);
  const rows = (list: { x: string; y: string | number }[]) => list.map(({ x, y }) => ({ x, y: Number(y) }));
  const [[stats], path, referrer, country, event, [direct]] = await Promise.all([
    sql`select count(distinct visitor) as visitors, count(distinct visit) as visits, count(*) as pageviews
      from analytics_events where kind = 'pageview' and created_at >= ${since}`,
    sql`select path as x, count(distinct visitor) as y from analytics_events
      where kind = 'pageview' and created_at >= ${since} group by path order by y desc, x limit 10`,
    sql`select referrer as x, count(distinct visitor) as y from analytics_events
      where kind = 'pageview' and referrer is not null and created_at >= ${since} group by referrer order by y desc, x limit 10`,
    sql`select country as x, count(distinct visitor) as y from analytics_events
      where kind = 'pageview' and country is not null and created_at >= ${since} group by country order by y desc, x limit 10`,
    sql`select target as x, count(*) as y from analytics_events
      where kind = 'link' and created_at >= ${since} group by target order by y desc, x limit 10`,
    // Direct: visitors whose visit began without a referrer from another site
    sql`select count(distinct visitor) as y from (select distinct on (visit) visitor, referrer from analytics_events
      where kind = 'pageview' and created_at >= ${since} order by visit, created_at) as entries where referrer is null`,
  ]);
  return {
    stats: { visitors: Number(stats.visitors), visits: Number(stats.visits), pageviews: Number(stats.pageviews) },
    path: rows(path as never), referrer: rows(referrer as never), country: rows(country as never), event: rows(event as never),
    direct: Number(direct.y),
  };
}
