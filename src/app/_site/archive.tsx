import Link from 'next/link';
import { cache } from 'react';
import { publicCategories, publicItems } from '@/server/home';
import { pathOf, type PublicItem } from '@/server/publish';
import { isoDate, longDate, readingTime } from '@/server/site';
import { within, type Category, type Tag } from '@/server/taxonomy';
import { PrivateLabel } from './private';

// A category's page and a tag's page: what is filed there, newest first.
// A category takes in the ones under it.

export const findCategory = cache(async (path: string[]) => {
  const tree = await publicCategories();
  const category = tree.find((c) => c.path === '/category/' + path.join('/'));
  if (!category) return null;
  const ids = within(tree, category.id);
  const items = (await publicItems()).filter((i) => i.categories.some((c) => ids.includes(c.id)));
  const trail: Category[] = [];
  for (let c: Category | undefined = category; c; c = tree.find((x) => x.id === c!.parentId)) trail.unshift(c);
  const children = tree.filter((c) => c.parentId === category.id);
  return { category, items, trail, children };
});

export const findTag = cache(async (slug: string): Promise<{ tag: Tag; items: PublicItem[] } | null> => {
  const items = (await publicItems()).filter((i) => i.tags.some((t) => t.slug === slug));
  const tag = items[0]?.tags.find((t) => t.slug === slug);
  return tag ? { tag, items } : null;
});

export function ArchiveList({ items }: { items: PublicItem[] }) {
  if (!items.length) return <p className="soft">Nothing here yet.</p>;
  return (
    <ol className="article-list archive-list">
      {items.map((p) => (
        <li key={p.bookId}>
          <Link href={pathOf(p)}>
            <span className="article-meta">
              <span>{p.type === 'book' ? 'Book' : 'Article'}</span>
              <time dateTime={isoDate(p.firstAt)}>{longDate(p.firstAt)}</time>
              <span>{p.type === 'book' ? (p.chapters === 1 ? '1 chapter' : `${p.chapters} chapters`) : p.locked ? <PrivateLabel /> : readingTime(p.words)}</span>
            </span>
            <span className="article-title">{p.title}</span>
            {p.excerpt ? <span className="article-excerpt">{p.excerpt}</span> : null}
          </Link>
        </li>
      ))}
    </ol>
  );
}
