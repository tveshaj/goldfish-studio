import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { pageMetadata, titled } from '@/server/meta';
import { redirectIfMoved } from '@/server/moved';
import { siteInfo, siteUrl } from '@/server/site';
import { ArchiveList, findTag } from '../../_site/archive';
import { JsonLd, Site, SiteFooter, SiteHeader } from '../../_site/parts';

export const dynamic = 'force-dynamic';

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const found = await findTag((await params).slug);
  if (!found) return {};
  const site = await siteInfo();
  const { tag, items } = found;
  return pageMetadata({
    title: titled(tag.name, site.title), path: `/tag/${tag.slug}`, feed: `/tag/${tag.slug}/feed.xml`,
    description: `Writing on ${tag.name} by ${site.authorName || site.title}: ${items.length === 1 ? 'one piece' : `${items.length} pieces`}.`,
  });
}

export default async function TagPage({ params }: Props) {
  const { slug } = await params;
  const found = await findTag(slug);
  if (!found) {
    await redirectIfMoved(`/tag/${slug}`);
    notFound();
  }
  const { tag, items } = found;
  const base = await siteUrl();
  return (
    <Site>
      <SiteHeader />
      <main>
        <header className="archive-head">
          <p className="section-label">Tag</p>
          <h1>{tag.name}</h1>
          <p className="archive-feed"><a href={`/tag/${tag.slug}/feed.xml`}>Follow {tag.name} (RSS)</a></p>
        </header>
        <ArchiveList items={items} />
      </main>
      <SiteFooter />
      <JsonLd data={{ '@context': 'https://schema.org', '@type': 'CollectionPage', name: tag.name, url: `${base}/tag/${tag.slug}` }} />
    </Site>
  );
}
