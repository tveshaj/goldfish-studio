import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { ReadingHeader, Site, SiteFooter } from '../../../_site/parts';
import { ChapterReading } from '../../../_site/reading';
import { banner, previewMetadata, previewPath, writersDraft } from '../../draft';

export const dynamic = 'force-dynamic';

type Props = { params: Promise<{ bookId: string; chapter: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return previewMetadata((await params).bookId);
}

export default async function PreviewChapterPage({ params }: Props) {
  const { bookId, chapter } = await params;
  const draft = await writersDraft(bookId);
  // an article, a part, or a chapter with no words yet: the book's own page is what there is to see
  const pages = draft.type === 'book' ? draft.pages.filter((c) => c.kind !== 'part') : [];
  const at = pages.findIndex((c) => c.id === chapter);
  if (at < 0) redirect(previewPath(bookId));
  const page = pages[at];
  const link = (c: (typeof pages)[number] | undefined) => c && { label: c.label, title: c.title, href: previewPath(bookId, c.id) };
  return (
    <Site draft={banner(draft, draft.livePages[page.id] ?? null)}>
      <ChapterReading
        book={{ title: draft.title, href: previewPath(bookId) }}
        header={<ReadingHeader sharePath={draft.livePages[page.id] ?? null} preview book={{ href: previewPath(bookId) }} />}
        chapter={page} html={page.html} prev={link(pages[at - 1])} next={link(pages[at + 1])}
      />
      <SiteFooter />
    </Site>
  );
}
