import { movedResponse } from '@/server/moved';
import { feedEntries, getPublic, pathOf } from '@/server/publish';
import { rss, siteInfo, siteUrl } from '@/server/site';

export const dynamic = 'force-dynamic';

export async function GET(_req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const book = await getPublic('book', slug);
  if (!book) return movedResponse(`/books/${slug}/feed.xml`);
  const site = await siteInfo();
  const base = await siteUrl();
  const entries = await feedEntries({ bookSlug: slug });
  return rss({
    title: `${book.title} · ${site.title}`, description: book.blurb || `New chapters of ${book.title}.`,
    url: base + pathOf(book), self: `${base}${pathOf(book)}/feed.xml`,
    items: entries.map((e) => ({ title: e.title, url: base + e.path, html: e.html, summary: e.summary, at: e.at })),
  });
}
