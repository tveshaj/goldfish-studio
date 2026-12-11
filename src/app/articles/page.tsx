import type { Metadata } from 'next';
import Link from 'next/link';
import { publicItems } from '@/server/home';
import { pageMetadata, titled } from '@/server/meta';
import { pathOf } from '@/server/publish';
import { isoDate, longDate, readingTime, siteInfo, siteUrl } from '@/server/site';
import { JsonLd, Site, SiteFooter, SiteHeader } from '../_site/parts';
import { PrivateLabel } from '../_site/private';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const site = await siteInfo();
  const articles = (await publicItems()).filter((i) => i.type === 'article');
  const count = articles.length === 1 ? 'one piece' : `${articles.length} pieces`;
  return pageMetadata({
    title: titled('Articles', site.title),
    path: '/articles',
    feed: '/articles/feed.xml',
    description: articles.length
      ? `Articles by ${site.authorName || site.title}: ${count}.`
      : `Articles by ${site.authorName || site.title}.`,
    noindex: articles.length === 0,
  });
}

export default async function ArticlesPage() {
  const articles = (await publicItems()).filter((i) => i.type === 'article');
  const base = await siteUrl();
  return (
    <Site>
      <SiteHeader current="/articles" />
      <main>
        <header className="archive-head">
          <p className="section-label">Writing</p>
          <h1>Articles</h1>
          <p className="archive-feed"><a href="/articles/feed.xml">Follow articles (RSS)</a></p>
        </header>
        {articles.length ? (
          <ol className="article-list">
            {articles.map((p) => (
              <li key={p.slug}>
                <Link href={pathOf(p)}>
                  <span className="article-meta">
                    <time dateTime={isoDate(p.firstAt)}>{longDate(p.firstAt)}</time>
                    {p.locked ? <PrivateLabel /> : (
                      <>
                        <span>{readingTime(p.words)}</span>
                        <span>{p.words.toLocaleString('en-GB')} words</span>
                      </>
                    )}
                  </span>
                  <span className="article-title">{p.title}</span>
                  {p.excerpt ? <span className="article-excerpt">{p.excerpt}</span> : null}
                </Link>
              </li>
            ))}
          </ol>
        ) : <p className="soft">Nothing here yet.</p>}
      </main>
      <SiteFooter />
      <JsonLd data={{ '@context': 'https://schema.org', '@type': 'CollectionPage', name: 'Articles', url: `${base}/articles` }} />
    </Site>
  );
}
