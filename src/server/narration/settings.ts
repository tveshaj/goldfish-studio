import type postgres from 'postgres';
import { db } from '@/server/db/client';
import { NARRATION_UNAVAILABLE, narrationAvailable } from './available';
import { assetsStatus, modelStatus } from './model';

type Sql = postgres.Sql | postgres.TransactionSql;

export async function lockRecordings(tx: postgres.TransactionSql) {
  await tx`select pg_advisory_xact_lock(1320598572, 2)`;
}

export async function locked<T>(work: (sql: postgres.TransactionSql) => Promise<T>): Promise<T> {
  return db().begin(async (tx) => {
    const [row] = await tx`select pg_try_advisory_xact_lock(1320598572, 1) as acquired`;
    if (!row.acquired) throw new Error('Another model operation is already in progress. Try again when it finishes.');
    return work(tx);
  }) as Promise<T>;
}

export async function narrationSettings(sql: Sql = db()) {
  const rows = await sql`select key, value from site_settings where key in ('narration_enabled', 'narration_ai_enabled')`;
  const settings = new Map(rows.map((row) => [row.key, row.value]));
  const available = narrationAvailable();
  return {
    available,
    enabled: available && settings.get('narration_enabled') === '1',
    aiEnabled: available && settings.get('narration_ai_enabled') === '1',
  };
}

export async function setNarrationSetting(sql: Sql, key: 'narration_enabled' | 'narration_ai_enabled', enabled: boolean) {
  await sql`insert into site_settings (key, value) values (${key}, ${enabled ? '1' : '0'})
    on conflict (key) do update set value = excluded.value`;
}

export async function changeNarrationSetting(key: 'enabled' | 'aiEnabled', enabled: boolean) {
  if (!enabled) {
    return db().begin(async (tx) => {
      await lockRecordings(tx);
      await tx`delete from narration_jobs`;
      if (key === 'enabled') await tx`delete from narration_recordings`;
      await setNarrationSetting(tx, key === 'enabled' ? 'narration_enabled' : 'narration_ai_enabled', false);
      return narrationSettings(tx);
    }) as Promise<{ available: boolean; enabled: boolean; aiEnabled: boolean }>;
  }
  if (!narrationAvailable()) throw new Error(NARRATION_UNAVAILABLE);
  return locked(async (tx) => {
    if (key === 'aiEnabled' && ((await modelStatus()).state !== 'downloaded' || !(await assetsStatus()).ready)) {
      throw new Error('Download the Kokoro model and voice files before enabling AI narration.');
    }
    await setNarrationSetting(tx, key === 'enabled' ? 'narration_enabled' : 'narration_ai_enabled', true);
    return narrationSettings(tx);
  });
}
