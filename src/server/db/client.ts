import postgres from 'postgres';

const g = globalThis as { __goldfishSql?: postgres.Sql };

export function db(): postgres.Sql {
  if (!g.__goldfishSql) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error('DATABASE_URL is not set');
    // prepare: false keeps pooled connections (Neon, pgbouncer) happy
    g.__goldfishSql = postgres(url, { max: 5, prepare: false, onnotice: () => {} });
  }
  return g.__goldfishSql;
}
