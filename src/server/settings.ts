import { db } from '@/server/db/client';

export async function readSettings(): Promise<Record<string, string>> {
  const rows = await db()`select key, value from site_settings`;
  return Object.fromEntries(rows.map((r) => [r.key as string, r.value as string]));
}

export async function writeSettings(values: Record<string, string>): Promise<void> {
  const sql = db();
  await sql.begin(async (tx) => {
    for (const [key, value] of Object.entries(values)) {
      await tx`insert into site_settings (key, value) values (${key}, ${value}) on conflict (key) do update set value = excluded.value`;
    }
  });
}

// Which generation of sessions is good. Asked on every guarded request, so it is
// remembered for a few seconds; the process that changes it knows at once.
const EPOCH_FOR = 5000;
const g = globalThis as { __goldfishEpoch?: { value: number; at: number } };

export async function sessionEpoch(): Promise<number> {
  const kept = g.__goldfishEpoch;
  if (kept && Date.now() - kept.at < EPOCH_FOR) return kept.value;
  const [row] = await db()`select value from site_settings where key = 'session_epoch'`;
  const value = row ? Number(row.value) || 0 : 0;
  g.__goldfishEpoch = { value, at: Date.now() };
  return value;
}

export async function nextSessionEpoch(): Promise<number> {
  const [row] = await db()`
    insert into site_settings (key, value) values ('session_epoch', '1')
    on conflict (key) do update set value = (site_settings.value::int + 1)::text returning value`;
  const value = Number(row.value);
  g.__goldfishEpoch = { value, at: Date.now() };
  return value;
}
