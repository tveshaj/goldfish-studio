import { createHash } from 'node:crypto';
import type postgres from 'postgres';
import { slugify } from './publish/sanitize';

// Categories (a tree the writer grows) and tags (a flat list), for books and articles.
// A category stays though nothing is in it; a tag goes once nothing carries it.

export class TaxonomyError extends Error {}

export interface Category { id: number; name: string; slug: string; parentId: number | null; position: number; depth: number; path: string }
export interface Tag { name: string; slug: string }

export const MAX_TERMS = 30;
const NAME_MAX = 80;

const named = (v: unknown) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, NAME_MAX) : '');
// (a name in another script still gets an address of its own)
export const termSlug = (name: string, kind: 'category' | 'tag') =>
  slugify(name) || `${kind}-${createHash('sha1').update(name.toLowerCase()).digest('hex').slice(0, 8)}`;

// the tree in reading order: each category under its parent, siblings by position
export function inOrder(rows: { id: number; name: string; slug: string; parentId: number | null; position?: number }[]): Category[] {
  const out: Category[] = [];
  const walk = (parent: number | null, depth: number, path: string) => {
    for (const r of rows.filter((x) => x.parentId === parent).sort((a, b) => (a.position ?? 0) - (b.position ?? 0) || a.name.localeCompare(b.name))) {
      const here = `${path}/${r.slug}`;
      out.push({ ...r, position: r.position ?? 0, depth, path: here });
      walk(r.id, depth + 1, here);
    }
  };
  walk(null, 0, '/category');
  return out;
}

// a category and every one under it
export function within(tree: Category[], id: number): number[] {
  const ids = [id];
  for (let i = 0; i < ids.length; i++) for (const c of tree) if (c.parentId === ids[i]) ids.push(c.id);
  return ids;
}

type Sql = postgres.Sql | postgres.TransactionSql;

export function createTaxonomy(sql: postgres.Sql) {
  async function categories(db: Sql = sql): Promise<Category[]> {
    const rows = await db`select id, name, slug, parent_id, position from categories`;
    return inOrder(rows.map((r) => ({ id: r.id as number, name: r.name as string, slug: r.slug as string, parentId: (r.parent_id as number | null) ?? null, position: r.position as number })));
  }

  async function tags(db: Sql = sql): Promise<Tag[]> {
    const rows = await db`select name, slug from tags order by lower(name)`;
    return rows.map((r) => ({ name: r.name as string, slug: r.slug as string }));
  }

  async function addCategory(rawName: unknown, rawParent: unknown): Promise<{ created: Category; categories: Category[] }> {
    const name = named(rawName);
    if (!name) throw new TaxonomyError('A category needs a name');
    const parent = rawParent === null || rawParent === undefined || rawParent === '' ? null : Number(rawParent);
    if (parent !== null && !Number.isInteger(parent)) throw new TaxonomyError('There is no such category to put it under');
    const id = await sql.begin(async (tx) => {
      await tx`lock table categories in share row exclusive mode`;
      if (parent !== null && !(await tx`select 1 from categories where id = ${parent}`).length) throw new TaxonomyError('There is no such category to put it under');
      const same = await tx`select id from categories where parent_id is not distinct from ${parent} and lower(name) = lower(${name})`;
      if (same.length) throw new TaxonomyError(`There is already a category called “${name}” there`);
      const base = termSlug(name, 'category');
      const taken = new Set((await tx`select slug from categories where parent_id is not distinct from ${parent}`).map((r) => r.slug as string));
      let slug = base;
      for (let i = 2; taken.has(slug); i++) slug = `${base}-${i}`;
      const [next] = await tx`select coalesce(max(position) + 1, 0)::int as position from categories where parent_id is not distinct from ${parent}`;
      const [row] = await tx`insert into categories (name, slug, parent_id, position) values (${name}, ${slug}, ${parent}, ${next.position}) returning id`;
      return row.id as number;
    });
    const all = await categories();
    return { created: all.find((c) => c.id === id)!, categories: all };
  }

  async function manage(rawOriginal: unknown, rawTree: unknown): Promise<Category[]> {
    if (!Array.isArray(rawOriginal) || !Array.isArray(rawTree)) throw new TaxonomyError('The category list is invalid');
    return sql.begin(async (tx) => {
      await tx`lock table categories in share row exclusive mode`;
      const current = await categories(tx);
      const snapshot = current.map(({ id, name, parentId, position }) => ({ id, name, parentId, position }));
      if (rawOriginal.length !== snapshot.length || snapshot.some((c, i) => {
        const given = rawOriginal[i];
        return !given || typeof given !== 'object' || given.id !== c.id || given.name !== c.name || given.parentId !== c.parentId || given.position !== c.position;
      })) throw new TaxonomyError('Categories changed elsewhere. Reload the page and open Publish again.');
      const byId = new Map(current.map((c) => [c.id, c]));
      const proposed: { id: number; name: string; parentId: number | null }[] = [];
      const seen = new Set<number>();
      for (const value of rawTree) {
        if (!value || typeof value !== 'object' || !Number.isInteger(value.id) ||
            (value.parentId !== null && !Number.isInteger(value.parentId)) || !byId.has(value.id) || seen.has(value.id)) {
          throw new TaxonomyError('The category list is invalid');
        }
        const rawName: unknown = value.name === undefined ? byId.get(value.id)!.name : value.name;
        if (typeof rawName !== 'string' || !rawName.trim()) throw new TaxonomyError('A category needs a name');
        const name = rawName.replace(/\s+/g, ' ').trim();
        if (name.length > NAME_MAX) throw new TaxonomyError(`A category name can have ${NAME_MAX} characters at most`);
        seen.add(value.id);
        proposed.push({ id: value.id, name, parentId: value.parentId });
      }
      const parents = new Map(proposed.map((c) => [c.id, c.parentId]));
      const siblings = new Map<number | null, { names: Set<string>; slugs: Set<string> }>();
      for (const c of proposed) {
        if (c.parentId !== null && !parents.has(c.parentId)) throw new TaxonomyError('A category cannot be under one that is deleted');
      }
      for (const c of proposed) {
        const visited = new Set<number>([c.id]);
        let parent = c.parentId;
        while (parent !== null) {
          if (visited.has(parent)) throw new TaxonomyError('A category cannot be under itself or its descendants');
          visited.add(parent);
          parent = parents.get(parent)!;
        }
        const category = byId.get(c.id)!;
        const group = siblings.get(c.parentId) || { names: new Set<string>(), slugs: new Set<string>() };
        const name = c.name.toLowerCase();
        if (group.names.has(name) || group.slugs.has(category.slug)) throw new TaxonomyError(`“${c.name}” conflicts with another category in that location. Move one of them first.`);
        group.names.add(name);
        group.slugs.add(category.slug);
        siblings.set(c.parentId, group);
      }
      // Temporarily free slugs so swaps and promotions cannot violate the sibling constraint.
      const used = new Set(current.map((c) => c.slug));
      for (const c of current) {
        let temporary = `category-temporary-${c.id}`;
        while (used.has(temporary)) temporary += '-x';
        used.add(temporary);
        await tx`update categories set slug = ${temporary} where id = ${c.id}`;
      }
      const positions = new Map<number | null, number>();
      for (const c of proposed) {
        const position = positions.get(c.parentId) ?? 0;
        positions.set(c.parentId, position + 1);
        await tx`update categories set name = ${c.name}, parent_id = ${c.parentId}, position = ${position} where id = ${c.id}`;
      }
      const deleted = current.filter((c) => !seen.has(c.id)).map((c) => c.id);
      if (deleted.length) await tx`delete from categories where id in ${tx(deleted)}`;
      for (const c of proposed) await tx`update categories set slug = ${byId.get(c.id)!.slug} where id = ${c.id}`;
      return categories(tx);
    });
  }

  async function of(bookId: string): Promise<{ categories: number[]; tags: string[] }> {
    const cats = await sql`select category_id from publication_categories where book_id = ${bookId} order by category_id`;
    const tg = await sql`select t.name from publication_tags p join tags t on t.id = p.tag_id where p.book_id = ${bookId} order by lower(t.name)`;
    return { categories: cats.map((r) => r.category_id as number), tags: tg.map((r) => r.name as string) };
  }

  // what a book or article is filed under, as it goes public (inside the publishing transaction)
  async function file(tx: Sql, bookId: string, given: { categories?: unknown; tags?: unknown }): Promise<void> {
    if (given.categories !== undefined) {
      const ids = [...new Set((Array.isArray(given.categories) ? given.categories : []).map(Number).filter(Number.isInteger))].slice(0, MAX_TERMS);
      const known = ids.length ? new Set((await tx`select id from categories where id in ${tx(ids)}`).map((r) => r.id as number)) : new Set<number>();
      if (ids.some((id) => !known.has(id))) throw new TaxonomyError('One of those categories is no longer there. Reopen Publish and choose again');
      await tx`delete from publication_categories where book_id = ${bookId}`;
      for (const id of ids) await tx`insert into publication_categories (book_id, category_id) values (${bookId}, ${id})`;
    }
    if (given.tags !== undefined) {
      const names = new Map<string, string>();
      for (const n of (Array.isArray(given.tags) ? given.tags : []).map(named).filter(Boolean)) {
        const slug = termSlug(n, 'tag');
        if (!names.has(slug)) names.set(slug, n);
      }
      if (names.size > MAX_TERMS) throw new TaxonomyError(`A book or article can carry ${MAX_TERMS} tags at most`);
      await tx`delete from publication_tags where book_id = ${bookId}`;
      for (const [slug, name] of names) {
        // (a tag keeps the spelling it was first given)
        const [t] = await tx`insert into tags (name, slug) values (${name}, ${slug}) on conflict (slug) do update set slug = excluded.slug returning id`;
        await tx`insert into publication_tags (book_id, tag_id) values (${bookId}, ${t.id})`;
      }
      await tx`delete from tags t where not exists (select 1 from publication_tags p where p.tag_id = t.id)`;
    }
  }

  // tags nothing carries any more (after a book leaves the site)
  async function tidy(): Promise<void> {
    await sql`delete from tags t where not exists (select 1 from publication_tags p where p.tag_id = t.id)`;
  }

  return { categories, tags, addCategory, manage, of, file, tidy };
}
