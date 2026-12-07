import type { Metadata } from 'next';
import Link from 'next/link';
import { publicItems } from '@/server/home';
import { pageMetadata, titled } from '@/server/meta';
import { pathOf } from '@/server/publish';
import { siteInfo, siteUrl } from '@/server/site';
import { JsonLd, Site, SiteFooter, SiteHeader } from '../_site/parts';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const site = await siteInfo();
  const books = (await publicItems()).filter((i) => i.type === 'book');
  const count = books.length === 1 ? 'one book' : `${books.length} books`;
  return pageMetadata({
    title: titled('Books', site.title),
    path: '/books',
    feed: '/feed.xml',
    description: books.length
      ? `Books by ${site.authorName || site.title}: ${count}.`
      : `Books by ${site.authorName || site.title}.`,
    noindex: books.length === 0,
  });
}

export default async function BooksPage() {
  const books = (await publicItems()).filter((i) => i.type === 'book');
  const base = await siteUrl();
  return (
    <Site>
      <SiteHeader current="/books" />
      <main>
        <header className="archive-head">
          <p className="section-label">Library</p>
          <h1>Books</h1>
        </header>
        {books.length ? (
          <ul className="book-grid">
            {books.map((b) => (
              <li key={b.slug}>
                <Link href={pathOf(b)}>
                  {b.cover
                    ? <img src={b.cover} alt="" width={400} height={640} loading="lazy" />
                    : <span className="cover-blank" aria-hidden="true">{b.title}</span>}
                  <span className="book-title">{b.title}</span>
                  <span className="book-meta">{b.chapters === 1 ? '1 chapter' : `${b.chapters} chapters`}</span>
                </Link>
              </li>
            ))}
          </ul>
        ) : <p className="soft">Nothing here yet.</p>}
      </main>
      <SiteFooter />
      <JsonLd data={{ '@context': 'https://schema.org', '@type': 'CollectionPage', name: 'Books', url: `${base}/books` }} />
    </Site>
  );
}
