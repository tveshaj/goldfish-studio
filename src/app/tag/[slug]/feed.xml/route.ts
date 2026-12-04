import { feedEntries } from '@/server/publish';
import { rss, siteInfo, siteUrl } from '@/server/site';
import { findTag } from '../../../_site/archive';

export const dynamic = 'force-dynamic';

export async function GET(_req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const found = await findTag((await params).slug);
  if (!found) return new Response('Not found', { status: 404 });
  const site = await siteInfo();
  const base = await siteUrl();
  const path = `/tag/${found.tag.slug}`;
  const entries = await feedEntries({ bookIds: found.items.map((i) => i.bookId) });
  return rss({
    title: `${found.tag.name} · ${site.title}`, description: `New writing on ${found.tag.name}.`,
    url: base + path, self: `${base}${path}/feed.xml`,
    items: entries.map((e) => ({ title: e.title, url: base + e.path, html: e.html, summary: e.summary, at: e.at })),
  });
}
