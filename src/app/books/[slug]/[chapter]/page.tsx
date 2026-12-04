import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { pageMetadata, titled } from '@/server/meta';
import { redirectIfMoved } from '@/server/moved';
import { getChapterReading, getPublic, getPublicNarration, pathOf } from '@/server/publish';
import { excerptOf } from '@/server/publish/sanitize';
import { siteInfo, siteUrl } from '@/server/site';
import { authorLd, JsonLd, ReadingHeader, Site, SiteFooter } from '../../../_site/parts';
import { ChapterReading } from '../../../_site/reading';

export const dynamic = 'force-dynamic';

type Props = { params: Promise<{ slug: string; chapter: string }> };

// a part is a heading in the contents, not a page to read
async function find(slug: string, chapterSlug: string) {
  const book = await getPublic('book', slug);
  const pages = book ? book.list.filter((c) => c.kind !== 'part') : [];
  const at = pages.findIndex((c) => c.slug === chapterSlug);
  if (!book || at < 0) return null;
  const reading = await getChapterReading(slug, chapterSlug);
  if (reading === null) return null;
  const chapter = pages[at];
  const name = [chapter.label, chapter.title].filter(Boolean).join(' · ') || book.title;
  return { book, chapter, name, html: reading.html, generation: reading.generation, prev: pages[at - 1], next: pages[at + 1] };
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug, chapter } = await params;
  const found = await find(slug, chapter);
  if (!found) return {};
  const site = await siteInfo();
  const { book } = found;
  return pageMetadata({
    title: titled(found.name, book.title, site.title), description: excerptOf(found.html, 160),
    path: pathOf(book, found.chapter), image: book.shareImage ?? book.cover,
    imageAlt: book.shareImage ? book.shareAlt : `Cover of ${book.title}`, noindex: book.noindex,
    type: 'article', feed: `${pathOf(book)}/feed.xml`, published: found.chapter.firstAt, modified: found.chapter.publishedAt,
    tags: book.tags.map((t) => t.name),
  });
}

export default async function ChapterPage({ params }: Props) {
  const { slug, chapter } = await params;
  const found = await find(slug, chapter);
  if (!found) {
    await redirectIfMoved(`/books/${slug}/${chapter}`);
    notFound();
  }
  const { book, chapter: ch, name, html, prev, next } = found;
  const site = await siteInfo();
  const base = await siteUrl();
  const narration = await getPublicNarration(book.bookId, found.generation);
  return (
    <Site>
      <ChapterReading
        book={{ title: book.title, href: pathOf(book) }}
        header={<ReadingHeader sharePath={pathOf(book, ch)} book={{ href: pathOf(book) }} />}
        chapter={ch} html={html} narration={narration}
        prev={prev && { ...prev, href: pathOf(book, prev) }} next={next && { ...next, href: pathOf(book, next) }}
      />
      <SiteFooter />
      <JsonLd data={{
        '@context': 'https://schema.org', '@type': 'Chapter', name, url: base + pathOf(book, ch), wordCount: ch.words,
        datePublished: ch.firstAt.toISOString(), dateModified: ch.publishedAt.toISOString(),
        author: await authorLd(book.author),
        isPartOf: { '@type': 'Book', name: book.title, url: base + pathOf(book) },
      }} />
    </Site>
  );
}
