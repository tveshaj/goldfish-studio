import { feedEntries } from '@/server/publish';
import { rss, siteInfo, siteUrl } from '@/server/site';
import { findCategory } from '../../../_site/archive';

export const dynamic = 'force-dynamic';

// /category/…/feed.xml (next.config.ts sends it here: the category's page takes every address under it)
export async function GET(_req: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const found = await findCategory((await params).path);
  if (!found) return new Response('Not found', { status: 404 });
  const site = await siteInfo();
  const base = await siteUrl();
  const { category, items } = found;
  const entries = await feedEntries({ bookIds: items.map((i) => i.bookId) });
  return rss({
    title: `${category.name} · ${site.title}`, description: `New writing in ${category.name}.`,
    url: base + category.path, self: `${base}${category.path}/feed.xml`,
    items: entries.map((e) => ({ title: e.title, url: base + e.path, html: e.html, summary: e.summary, at: e.at })),
  });
}
