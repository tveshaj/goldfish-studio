import type postgres from 'postgres';

export interface FileRow {
  content: string | null;
  bytes: Uint8Array | null;
  size: number;
  mtime: number;
}

export interface FileStat {
  path: string;
  size: number;
  mtime: number;
}

// A NEO Library folder as rows: every method works on paths inside it
export interface Files {
  /** Held until the transaction ends: one writer at a time per path, there or not */
  lock(path: string): Promise<void>;
  /** lock() for each path, in one go */
  lockAll(paths: string[]): Promise<void>;
  read(path: string): Promise<FileRow | null>;
  /** read() for each path, in one go: the ones there, by path */
  readAll(paths: string[]): Promise<Map<string, FileRow>>;
  write(path: string, data: string | Uint8Array): Promise<void>;
  remove(path: string): Promise<boolean>;
  list(prefix: string): Promise<FileStat[]>;
  removeAll(prefix: string): Promise<void>;
  move(fromPrefix: string, toPrefix: string): Promise<void>;
}

export interface Backend {
  tx<T>(fn: (files: Files) => Promise<T>): Promise<T>;
}

class PgFiles implements Files {
  constructor(private q: postgres.Sql | postgres.TransactionSql) {}

  async lock(path: string) {
    await this.q`select pg_advisory_xact_lock(hashtextextended(${path}::text, 0))`;
  }

  async lockAll(paths: string[]) {
    if (!paths.length) return;
    await this.q`select pg_advisory_xact_lock(hashtextextended(p, 0)) from unnest(${paths}::text[]) as p`;
  }

  async read(path: string): Promise<FileRow | null> {
    const [r] = await this.q`select content, bytes, size, mtime::float8 as mtime from library_files where path = ${path}`;
    return r ? { content: r.content, bytes: r.bytes, size: r.size, mtime: r.mtime } : null;
  }

  async readAll(paths: string[]): Promise<Map<string, FileRow>> {
    if (!paths.length) return new Map();
    const rows = await this.q`select path, content, bytes, size, mtime::float8 as mtime from library_files where path in ${this.q(paths)}`;
    return new Map(rows.map((r) => [r.path as string, { content: r.content, bytes: r.bytes, size: r.size, mtime: r.mtime }]));
  }

  async write(path: string, data: string | Uint8Array) {
    // Postgres text can't hold a NUL
    const content = typeof data === 'string' ? data.replace(/\u0000/g, '') : null;
    const bytes = typeof data === 'string' ? null : Buffer.from(data);
    const size = content !== null ? Buffer.byteLength(content) : bytes!.length;
    // a rewrite always moves the stamp on, even within one millisecond
    await this.q`
      insert into library_files (path, content, bytes, size, mtime)
      values (${path}, ${content}, ${bytes}, ${size}, ${Date.now()})
      on conflict (path) do update set content = excluded.content, bytes = excluded.bytes,
        size = excluded.size, mtime = greatest(excluded.mtime, library_files.mtime + 1)`;
  }

  async remove(path: string) {
    const r = await this.q`delete from library_files where path = ${path}`;
    return r.count > 0;
  }

  async list(prefix: string): Promise<FileStat[]> {
    const rows = await this.q`
      select path, size, mtime::float8 as mtime from library_files
      where starts_with(path, ${prefix}::text) order by path`;
    return rows.map((r) => ({ path: r.path, size: r.size, mtime: r.mtime }));
  }

  async removeAll(prefix: string) {
    await this.q`delete from library_files where starts_with(path, ${prefix}::text)`;
  }

  async move(fromPrefix: string, toPrefix: string) {
    await this.q`
      update library_files set path = ${toPrefix}::text || substr(path, length(${fromPrefix}::text) + 1)
      where starts_with(path, ${fromPrefix}::text)`;
  }
}

export function pgBackend(sql: postgres.Sql): Backend {
  return { tx: (fn) => sql.begin((t) => fn(new PgFiles(t as unknown as postgres.Sql))) as Promise<never> };
}

export function pgTransactionBackend(tx: postgres.TransactionSql): Backend {
  return { tx: (fn) => fn(new PgFiles(tx)) };
}

// The same folder in memory, for tests: one transaction at a time
export function memoryBackend(): Backend & { rows: Map<string, FileRow> } {
  const rows = new Map<string, FileRow>();
  let queue: Promise<unknown> = Promise.resolve();
  const files: Files = {
    async lock() {},
    async lockAll() {},
    async read(path) { return rows.get(path) ?? null; },
    async readAll(paths) {
      return new Map(paths.flatMap((p) => (rows.has(p) ? [[p, rows.get(p)!] as const] : [])));
    },
    async write(path, data) {
      const prev = rows.get(path);
      const mtime = Math.max(Date.now(), prev ? prev.mtime + 1 : 0);
      rows.set(path, typeof data === 'string'
        ? { content: data, bytes: null, size: Buffer.byteLength(data), mtime }
        : { content: null, bytes: data, size: data.length, mtime });
    },
    async remove(path) { return rows.delete(path); },
    async list(prefix) {
      return [...rows].filter(([p]) => p.startsWith(prefix)).sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([path, r]) => ({ path, size: r.size, mtime: r.mtime }));
    },
    async removeAll(prefix) { for (const p of [...rows.keys()]) if (p.startsWith(prefix)) rows.delete(p); },
    async move(from, to) {
      for (const [p, r] of [...rows]) if (p.startsWith(from)) { rows.delete(p); rows.set(to + p.slice(from.length), r); }
    },
  };
  return {
    rows,
    tx<T>(fn: (f: Files) => Promise<T>) {
      const run = queue.then(() => fn(files));
      queue = run.catch(() => {});
      return run;
    },
  };
}
