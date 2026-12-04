import { feedEntries } from '@/server/publish';
import { rss, siteInfo, siteUrl } from '@/server/site';

export const dynamic = 'force-dynamic';

export async function GET() {
  const site = await siteInfo();
  const base = await siteUrl();
  const entries = await feedEntries({ type: 'article' });
  return rss({
    title: `${site.title}: Writing`, description: site.description, url: base, self: `${base}/articles/feed.xml`,
    items: entries.map((e) => ({ title: e.title, url: base + e.path, html: e.html, summary: e.summary, at: e.at })),
  });
}
