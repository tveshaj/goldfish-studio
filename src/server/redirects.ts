import type postgres from 'postgres';

// Where an address that no longer holds a page sends its readers. A "moved" row is
// written when a book or article changes its address, and points at the item itself
// (so moving it again makes no chain); an "added" row is the writer's own.
// A live page always answers first: these are asked only when nothing is there.

export class RedirectError extends Error {}

export interface RedirectRow {
  /** the row's key: the path, without its /* */
  key: string;
  /** as shown: /books/old/* */
  from: string;
  to: string;
  kind: 'moved' | 'added';
  /** for a moved row, what moved */
  title: string | null;
  createdAt: string;
  hits: number;
  lastHitAt: string | null;
}

const RESERVED = ['/studio', '/api', '/login', '/_next', '/covers', '/media', '/feeds', '/site-icon'];
const FILES = ['/feed.xml', '/articles/feed.xml', '/sitemap.xml', '/robots.txt'];
const SHAPE = /^(\/[a-z0-9._~-]+)+$/;
const ITEM = /^\/(articles|books)\/([^/]+)(?:\/([^/]+))?$/;

// a path as it is kept and looked up: lower case, no slash at its end
export function cleanPath(raw: string): string | null {
  const p = raw.trim().toLowerCase().replace(/\/+$/, '');
  if (p.length > 300 || !SHAPE.test(p) || p.split('/').some((s) => s === '.' || s === '..')) return null;
  return p;
}

const under = (path: string, root: string) => path === root || path.startsWith(root + '/');
const itemPath = (type: string, slug: string) => `/${type === 'article' ? 'articles' : 'books'}/${slug}`;

export function createRedirects(sql: postgres.Sql) {
  // the redirect that answers for a path: one from exactly there, else the longest /* over it
  async function match(path: string) {
    const [row] = await sql`
      select from_path, wildcard, book_id, to_target from redirects
      where from_path = ${path} or (wildcard and starts_with(${path}::text, from_path || '/'))
      order by (from_path = ${path} and not wildcard) desc, length(from_path) desc limit 1`;
    return row as { from_path: string; wildcard: boolean; book_id: string | null; to_target: string | null } | undefined;
  }

  async function publicItem(bookId: string) {
    const [p] = await sql`
      select type, slug, title from publications p
      where book_id = ${bookId} and exists (select 1 from published_chapters c where c.book_id = p.book_id)`;
    return p as { type: string; slug: string; title: string } | undefined;
  }

  async function live(path: string): Promise<boolean> {
    const m = path.match(ITEM);
    if (!m || (m[1] === 'articles' && m[3])) return false;
    const rows = await sql`
      select c.slug, c.kind from publications p join published_chapters c on c.book_id = p.book_id
      where p.type = ${m[1] === 'articles' ? 'article' : 'book'} and p.slug = ${m[2]}`;
    if (!rows.length || !m[3]) return rows.length > 0;
    return m[3] === 'feed.xml' || rows.some((r) => r.slug === m[3] && r.kind !== 'part');
  }

  async function resolve(raw: string): Promise<{ key: string | null; to: string } | null> {
    const path = cleanPath(raw);
    if (!path) return null;
    // a moved item's cover moved with it
    const cover = path.match(/^\/covers\/([^/]+)$/);
    if (cover) {
      const [row] = await sql`
        select p.slug from redirects r join publications p on p.book_id = r.book_id
        where r.from_path in (${'/books/' + cover[1]}, ${'/articles/' + cover[1]})
          and exists (select 1 from published_chapters c where c.book_id = p.book_id)`;
      return row ? { key: null, to: '/covers/' + row.slug } : null;
    }
    const row = await match(path);
    if (!row) return null;
    const rest = path.slice(row.from_path.length);
    if (row.book_id) {
      const item = await publicItem(row.book_id);
      return item ? { key: row.from_path, to: itemPath(item.type, item.slug) + rest } : null;
    }
    const target = row.to_target as string;
    return { key: row.from_path, to: target.endsWith('/*') ? (target.slice(0, -2) + rest) || '/' : target };
  }

  // the address to go to, counted as a visit
  async function follow(raw: string): Promise<string | null> {
    const found = await resolve(raw);
    if (!found) return null;
    if (found.key) await sql`update redirects set hits = hits + 1, last_hit_at = now() where from_path = ${found.key}`;
    return found.to;
  }

  async function list(): Promise<RedirectRow[]> {
    const rows = await sql`
      select r.from_path, r.wildcard, r.book_id, r.to_target, r.created_at, r.hits, r.last_hit_at, p.type, p.slug, p.title,
        exists (select 1 from published_chapters c where c.book_id = r.book_id) as public
      from redirects r left join publications p on p.book_id = r.book_id order by r.created_at desc, r.from_path`;
    return rows.map((r) => {
      const star = r.wildcard ? '/*' : '';
      return {
        key: r.from_path, from: r.from_path + star,
        to: !r.book_id ? r.to_target : r.public ? itemPath(r.type, r.slug) + star : '(not on the site now)',
        kind: r.book_id ? 'moved' as const : 'added' as const, title: r.book_id ? r.title : null,
        createdAt: (r.created_at as Date).toISOString(), hits: r.hits,
        lastHitAt: r.last_hit_at ? (r.last_hit_at as Date).toISOString() : null,
      };
    });
  }

  async function add(fromRaw: unknown, toRaw: unknown): Promise<void> {
    if (typeof fromRaw !== 'string' || typeof toRaw !== 'string') throw new RedirectError('A redirect has a From and a To');
    let from = fromRaw.trim();
    const wildcard = from.endsWith('/*');
    if (wildcard) from = from.slice(0, -2);
    if (from === '' || from === '/') throw new RedirectError(wildcard ? 'A redirect cannot take the whole site' : 'The home page cannot be redirected');
    const path = cleanPath(from);
    if (!path) throw new RedirectError('From is a path on this site, such as /old-page: letters, numbers, hyphens and dots');
    if (RESERVED.some((r) => under(path, r)) || FILES.includes(path)) throw new RedirectError('That address belongs to the site itself');

    let to = toRaw.trim();
    const carry = to.endsWith('/*');
    if (carry && !wildcard) throw new RedirectError('To can end in /* only when From does');
    const base = (carry ? to.slice(0, -2) : to) || '/';
    let local: string | null = null;
    if (/^https?:\/\//i.test(base)) {
      try { new URL(base); } catch { throw new RedirectError('That full address is not one a browser can open'); }
    } else {
      if (!base.startsWith('/') || base.startsWith('//') || /[\s\\]/.test(base)) {
        throw new RedirectError('To is a path on this site (/articles/new) or a full address (https://…)');
      }
      local = cleanPath(base.split(/[?#]/)[0]);
    }
    if (to.length > 500) throw new RedirectError('That address is too long');
    if (to === '') to = '/';

    if (!wildcard && (await live(path))) throw new RedirectError('A page is live at that address. A redirect works only where there is no page');
    if (local && (local === path || (wildcard && under(local, path)))) throw new RedirectError('That would send readers round in a circle');
    // (a live page answers before any redirect over it: no chain through one)
    const onward = local && !(await live(local)) ? await match(local) : undefined;
    if (onward) throw new RedirectError(`${onward.from_path} is itself redirected: point at where it goes instead`);
    for (const r of await sql`select from_path, to_target from redirects where to_target like '/%'`) {
      const target = cleanPath((r.to_target as string).replace(/\/\*$/, '').split(/[?#]/)[0]);
      if (target && (target === path || (wildcard && under(target, path) && !(await live(target))))) {
        throw new RedirectError(`${r.from_path} already redirects to there: that would make a chain`);
      }
    }
    const made = await sql`
      insert into redirects (from_path, wildcard, to_target) values (${path}, ${wildcard}, ${to})
      on conflict (from_path) do nothing returning from_path`;
    if (!made.length) throw new RedirectError('There is already a redirect from that address');
  }

  async function remove(key: unknown): Promise<boolean> {
    if (typeof key !== 'string') return false;
    const gone = await sql`delete from redirects where from_path = ${key} returning from_path`;
    return gone.length > 0;
  }

  // A book erased for good: the redirects that led to its addresses go with it
  // (unless something else has come to live at one since)
  async function forget(paths: string[]): Promise<number> {
    let gone = 0;
    for (const p of paths) {
      const m = p.match(/^\/(articles|books)\/([^/]+)$/);
      if (!m) continue;
      const [taken] = await sql`select 1 from publications where type = ${m[1] === 'articles' ? 'article' : 'book'} and slug = ${m[2]}`;
      if (taken) continue;
      for (const r of await sql`select from_path, to_target from redirects where to_target like '/%'`) {
        const target = cleanPath((r.to_target as string).replace(/\/\*$/, '').split(/[?#]/)[0]);
        if (!target || !under(target, p)) continue;
        await sql`delete from redirects where from_path = ${r.from_path}`;
        gone++;
      }
    }
    return gone;
  }

  return { resolve, follow, list, add, remove, forget };
}
