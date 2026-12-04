import type { Metadata } from 'next';
import { ReadingHeader, Site, SiteFooter, Terms } from '../../_site/parts';
import { BookArticle, ArticleReading } from '../../_site/reading';
import { banner, previewMetadata, previewPath, writersDraft } from '../draft';

export const dynamic = 'force-dynamic';

type Props = { params: Promise<{ bookId: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return previewMetadata((await params).bookId);
}

export default async function PreviewPage({ params }: Props) {
  const { bookId } = await params;
  const draft = await writersDraft(bookId);
  const { live } = draft;
  const head = { title: draft.title, subtitle: draft.subtitle, author: draft.author, cover: live?.cover ?? null };
  const terms = live ? <Terms item={live} /> : null;
  const article = draft.type === 'article' ? draft.pages[0] : null;
  return (
    <Site draft={banner(draft, draft.livePath)}>
      <ReadingHeader sharePath={draft.livePath} preview />
      <main>
        {draft.type === 'article' ? (
          <ArticleReading
            article={head} html={article?.html ?? ''} words={article?.words ?? 0}
            dates={live ? { first: live.firstAt, last: live.lastAt } : null} terms={terms}
          />
        ) : (
          <BookArticle
            book={head} blurb={draft.blurb} lastAt={live?.lastAt ?? null} terms={terms}
            list={draft.pages.map((c) => ({ key: c.id, kind: c.kind, label: c.label, title: c.title, words: c.words, href: previewPath(bookId, c.id) }))}
          />
        )}
      </main>
      <SiteFooter />
    </Site>
  );
}
