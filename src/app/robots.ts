import type { MetadataRoute } from 'next';
import { siteInfo, siteUrl } from '@/server/site';
import { db } from '@/server/db/client';

export const dynamic = 'force-dynamic';

// AI companies' crawlers (Site → General): those that say who they are, and obey
const AI_CRAWLERS = [
  'GPTBot', 'ChatGPT-User', 'OAI-SearchBot', 'ClaudeBot', 'Claude-Web', 'anthropic-ai', 'Google-Extended', 'Applebot-Extended',
  'CCBot', 'PerplexityBot', 'Perplexity-User', 'Bytespider', 'Meta-ExternalAgent', 'Amazonbot', 'cohere-ai', 'Diffbot', 'omgili', 'Timpibot',
];

export default async function robots(): Promise<MetadataRoute.Robots> {
  const site = await siteInfo();
  const rules: MetadataRoute.Robots['rules'] = [{ userAgent: '*', allow: '/', disallow: ['/studio/', '/api/', '/login'] }];
  if (site.blockAi) {
    rules.push({ userAgent: AI_CRAWLERS, disallow: '/' });
  } else if (process.env.DATABASE_URL) {
    const items = await db()`select p.type, p.slug from publications p
      where p.block_ai and exists (select 1 from published_chapters c where c.book_id = p.book_id)`;
    const paths = items.flatMap((item) => {
      const path = `/${item.type === 'book' ? 'books' : 'articles'}/${item.slug}`;
      return item.type === 'book' ? [path + '$', path + '/'] : [path + '$'];
    });
    if (paths.length) rules.push({ userAgent: AI_CRAWLERS, allow: '/', disallow: ['/studio/', '/api/', '/login', ...paths] });
  }
  return { rules, sitemap: site.noindex ? undefined : `${await siteUrl()}/sitemap.xml` };
}
