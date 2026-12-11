import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { titled, pageMetadata } from '@/server/meta';
import { redirectIfMoved } from '@/server/moved';
import { getPublic, getPublicNarration, pathOf } from '@/server/publish';
import { readerAccess } from '@/server/publish/access';
import { siteInfo, siteUrl } from '@/server/site';
import { authorLd, JsonLd, ReadingHeader, Site, SiteFooter, Terms } from '../../_site/parts';
import { LockedBox, PrivateBar, unlockError } from '../../_site/private';
import { ArticleReading } from '../../_site/reading';

export const dynamic = 'force-dynamic';

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<{ unlock?: string | string[] }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  // (read as a stranger would: a private article's excerpt is its summary or nothing)
  const article = await getPublic('article', (await params).slug);
  if (!article) return {};
  const site = await siteInfo();
  return pageMetadata({
    title: titled(article.title, site.title),
    description: article.description || article.excerpt || (article.locked ? 'This article is private.' : ''), path: pathOf(article),
    image: article.shareImage ?? article.cover, imageAlt: article.shareImage ? article.shareAlt : `Cover of ${article.title}`,
    noindex: article.noindex || article.locked, type: 'article', feed: '/articles/feed.xml', published: article.firstAt, modified: article.lastAt,
    tags: article.tags.map((t) => t.name),
  });
}

export default async function ArticlePage({ params, searchParams }: Props) {
  const { slug } = await params;
  const article = await getPublic('article', slug, await readerAccess());
  if (!article) {
    await redirectIfMoved(`/articles/${slug}`);
    notFound();
  }
  const site = await siteInfo();
  const base = await siteUrl();
  const narration = await getPublicNarration(article.bookId, article.generation);
  const error = unlockError((await searchParams).unlock);
  return (
    <Site>
      <ReadingHeader sharePath={pathOf(article)} />
      <main>
        <ArticleReading
          article={article} html={article.html} words={article.words} dates={{ first: article.firstAt, last: article.lastAt }}
          terms={<Terms item={article} />} narration={narration}
          privacy={article.locked ? {
            state: article.open ? 'open' : 'locked',
            locked: (
              <>
                {article.blurb ? <p className="blurb locked-blurb">{article.blurb}</p> : null}
                <LockedBox what="article" type="article" slug={article.slug} error={error} />
              </>
            ),
            notice: article.password ? <PrivateBar password={article.password} /> : undefined,
          } : undefined}
        />
      </main>
      <SiteFooter />
      <JsonLd data={{
        '@context': 'https://schema.org', '@type': 'BlogPosting', headline: article.title,
        description: article.description || article.excerpt, url: base + pathOf(article),
        wordCount: article.locked ? undefined : article.words,
        datePublished: article.firstAt.toISOString(), dateModified: article.lastAt.toISOString(),
        author: await authorLd(article.author),
        image: article.shareImage || article.cover ? base + (article.shareImage ?? article.cover) : undefined,
        articleSection: article.categories.map((c) => c.name), keywords: article.tags.map((t) => t.name).join(', ') || undefined,
      }} />
    </Site>
  );
}
