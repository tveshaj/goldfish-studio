import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { pageMetadata, titled } from '@/server/meta';
import { redirectIfMoved } from '@/server/moved';
import { siteInfo, siteUrl } from '@/server/site';
import { ArchiveList, findCategory } from '../../_site/archive';
import { JsonLd, Site, SiteFooter, SiteHeader } from '../../_site/parts';

export const dynamic = 'force-dynamic';

type Props = { params: Promise<{ path: string[] }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const found = await findCategory((await params).path);
  if (!found) return {};
  const site = await siteInfo();
  const { category, items } = found;
  return pageMetadata({
    title: titled(category.name, site.title), path: category.path, feed: `${category.path}/feed.xml`,
    description: `${category.name}: ${items.length === 1 ? 'one piece' : `${items.length} pieces`} of writing by ${site.authorName || site.title}.`,
    // (an empty one is no page for a search engine)
    noindex: items.length === 0,
  });
}

export default async function CategoryPage({ params }: Props) {
  const { path } = await params;
  const found = await findCategory(path);
  if (!found) {
    await redirectIfMoved('/category/' + path.join('/'));
    notFound();
  }
  const { category, items, trail, children } = found;
  const base = await siteUrl();
  return (
    <Site>
      <SiteHeader />
      <main>
        <header className="archive-head">
          <p className="section-label">
            {trail.length > 1
              ? trail.slice(0, -1).map((c) => <Link key={c.id} href={c.path}>{c.name}</Link>)
              : 'Category'}
          </p>
          <h1>{category.name}</h1>
          {children.length ? (
            <p className="archive-children">
              {children.map((c) => <Link key={c.id} href={c.path}>{c.name}</Link>)}
            </p>
          ) : null}
          <p className="archive-feed"><a href={`${category.path}/feed.xml`}>Follow {category.name} (RSS)</a></p>
        </header>
        <ArchiveList items={items} />
      </main>
      <SiteFooter />
      <JsonLd data={{
        '@context': 'https://schema.org', '@type': 'CollectionPage', name: category.name, url: base + category.path,
        breadcrumb: {
          '@type': 'BreadcrumbList',
          itemListElement: trail.map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.name, item: base + c.path })),
        },
      }} />
    </Site>
  );
}
