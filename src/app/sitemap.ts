import type { MetadataRoute } from 'next';
import { categoryTree, getPublic, listPublic, pathOf } from '@/server/publish';
import { siteInfo, siteUrl } from '@/server/site';

export const dynamic = 'force-dynamic';

// what search engines are invited to: not what the writer has hidden from them, nor what is private
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  if ((await siteInfo()).noindex) return [];
  const base = await siteUrl();
  const items = (await listPublic()).filter((i) => !i.noindex);
  const pages: MetadataRoute.Sitemap = [{ url: `${base}/` }];
  if (items.some((i) => i.type === 'article')) pages.push({ url: `${base}/articles` });
  if (items.some((i) => i.type === 'book')) pages.push({ url: `${base}/books` });
  for (const item of items) {
    if (!item.locked) pages.push({ url: base + pathOf(item), lastModified: item.lastAt });
    if (item.type !== 'book') continue;
    const book = await getPublic('book', item.slug);
    for (const c of book ? book.list : []) {
      if (c.kind !== 'part' && !c.locked) pages.push({ url: base + pathOf(item, c), lastModified: c.publishedAt });
    }
  }
  const filed = new Set(items.flatMap((i) => i.categories.map((c) => c.path)));
  for (const c of await categoryTree()) if (filed.has(c.path)) pages.push({ url: base + c.path });
  for (const slug of new Set(items.flatMap((i) => i.tags.map((t) => t.slug)))) pages.push({ url: `${base}/tag/${slug}` });
  return pages;
}
