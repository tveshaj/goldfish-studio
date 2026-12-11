import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { pageMetadata, titled } from '@/server/meta';
import { redirectIfMoved } from '@/server/moved';
import { getPublic, pathOf } from '@/server/publish';
import { siteInfo, siteUrl } from '@/server/site';
import { authorLd, JsonLd, ReadingHeader, Site, SiteFooter, Terms } from '../../_site/parts';
import { BookArticle } from '../../_site/reading';

export const dynamic = 'force-dynamic';

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const book = await getPublic('book', (await params).slug);
  if (!book) return {};
  const site = await siteInfo();
  return pageMetadata({
    title: titled(book.subtitle ? `${book.title}: ${book.subtitle}` : book.title, site.title),
    description: book.description || book.blurb || `${book.title}${book.author ? ` by ${book.author}` : ''}.`,
    path: pathOf(book), image: book.shareImage ?? book.cover,
    imageAlt: book.shareImage ? book.shareAlt : `Cover of ${book.title}`,
    noindex: book.noindex, type: 'book', feed: `${pathOf(book)}/feed.xml`, tags: book.tags.map((t) => t.name),
  });
}

export default async function BookPage({ params }: Props) {
  const { slug } = await params;
  const book = await getPublic('book', slug);
  if (!book) {
    await redirectIfMoved(`/books/${slug}`);
    notFound();
  }
  const site = await siteInfo();
  const base = await siteUrl();
  return (
    <Site>
      <ReadingHeader sharePath={pathOf(book)} />
      <main>
        <BookArticle
          book={book} blurb={book.blurb} lastAt={book.lastAt} terms={<Terms item={book} />}
          list={book.list.map((c) => ({ key: c.slug, kind: c.kind, label: c.label, title: c.title, words: c.words, href: pathOf(book, c), locked: c.locked }))}
        />
      </main>
      <SiteFooter />
      <JsonLd data={{
        '@context': 'https://schema.org', '@type': 'Book', name: book.title, url: base + pathOf(book),
        description: book.description || book.blurb || undefined, author: await authorLd(book.author),
        image: (book.shareImage ?? book.cover) ? base + (book.shareImage ?? book.cover) : undefined, inLanguage: 'en',
        genre: book.categories.map((c) => c.name), keywords: book.tags.map((t) => t.name).join(', ') || undefined,
        hasPart: book.list.filter((c) => c.kind !== 'part').map((c) => ({
          '@type': 'Chapter', name: [c.label, c.title].filter(Boolean).join(' · ') || book.title, url: base + pathOf(book, c),
        })),
      }} />
    </Site>
  );
}
