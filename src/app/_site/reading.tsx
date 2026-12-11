import Link from 'next/link';
import type { ReactNode } from 'react';
import { isoDate, longDate, readingTime } from '@/server/site';
import { Prose } from './parts';
import { NarrationPlayer } from './narration-player';
import { PrivateLabel } from './private';

// What a reader reads: shared by the public pages and the writer's preview of the draft,
// so a preview is the page readers would get.

export interface ReadingHead { title: string; subtitle: string; author: string; cover: string | null }
export interface ContentsEntry { key: string; kind: string; label: string; title: string; words: number; href: string; locked?: boolean }
export interface ChapterLink { label: string; title: string; href: string }
/** a private page: 'locked' shows `locked` in place of the words; 'open' is unlocked for this reader */
export interface Privacy { state: 'locked' | 'open'; locked: ReactNode; notice?: ReactNode }

export function ArticleReading({ article, html, words, dates, terms, narration, privacy }: {
  article: ReadingHead; html: string; words: number; dates: { first: Date; last: Date } | null; terms?: ReactNode; narration?: string | null;
  privacy?: Privacy;
}) {
  const revised = dates && isoDate(dates.last) !== isoDate(dates.first);
  const shut = privacy?.state === 'locked';
  return (
    <article className="reading">
      {privacy?.notice}
      <header className="reading-head">
        <p className="meta">
          {dates ? <time dateTime={isoDate(dates.first)}>{longDate(dates.first)}</time> : null}
          {shut ? null : <span>{readingTime(words)}</span>}
          {revised && !shut ? <span>Revised {longDate(dates.last)}</span> : null}
          {privacy ? <PrivateLabel open={!shut && !privacy.notice} /> : null}
        </p>
        <h1>{article.title}</h1>
        {article.subtitle ? <p className="subtitle">{article.subtitle}</p> : null}
        {article.author ? <p className="byline">{article.author}</p> : null}
      </header>
      {article.cover ? <img className="reading-cover" src={article.cover} alt="" width={400} height={640} fetchPriority="high" /> : null}
      {shut ? privacy.locked : (
        <>
          {narration ? <NarrationPlayer id={narration} /> : null}
          <Prose html={html} className="essay" />
        </>
      )}
      {terms}
      <nav className="reading-nav" aria-label="More">
        <Link href="/articles">All writing</Link>
      </nav>
    </article>
  );
}

export function BookArticle({ book, blurb, list, lastAt, terms }: {
  book: ReadingHead; blurb: string; list: ContentsEntry[]; lastAt: Date | null; terms?: ReactNode;
}) {
  const pages = list.filter((c) => c.kind !== 'part');
  const first = pages[0];
  return (
    <article className="book">
      <header className="book-head">
        {book.cover ? <img src={book.cover} alt={`Cover of ${book.title}`} width={400} height={640} fetchPriority="high" /> : null}
        <div>
          <h1>{book.title}</h1>
          {book.subtitle ? <p className="subtitle">{book.subtitle}</p> : null}
          {book.author ? <p className="byline">{book.author}</p> : null}
          {blurb ? <p className="blurb">{blurb}</p> : null}
          <p className="meta">
            <span>{pages.length === 1 ? '1 chapter' : `${pages.length} chapters`}</span>
            {lastAt ? <span>Last added {longDate(lastAt)}</span> : null}
          </p>
          {first ? <Link className="button" href={first.href}>Start reading</Link> : null}
          {terms}
        </div>
      </header>

      <section aria-labelledby="contents-label">
        <h2 id="contents-label" className="section-label">Contents</h2>
        <ol className="contents">
          {list.map((c) => (c.kind === 'part' ? (
            <li key={c.key} className="contents-part">{[c.label, c.title].filter(Boolean).join(' · ')}</li>
          ) : (
            <li key={c.key}>
              <Link href={c.href}>
                <span className="contents-label">{c.title ? c.label : ''}</span>
                <span className="contents-title">{c.title || c.label || book.title}</span>
                <span className="contents-time">{c.locked ? <PrivateLabel /> : readingTime(c.words)}</span>
              </Link>
            </li>
          )))}
        </ol>
      </section>
    </article>
  );
}

// a chapter's page has the book's own header, not the site's
export function ChapterReading({ book, header, chapter, html, prev, next, narration, privacy }: {
  book: { title: string; href: string }; header: ReactNode;
  chapter: { label: string; title: string; words: number }; html: string; prev?: ChapterLink; next?: ChapterLink; narration?: string | null;
  privacy?: Privacy;
}) {
  const label = (c: { label: string; title: string }) => [c.label, c.title].filter(Boolean).join(' · ') || book.title;
  const shut = privacy?.state === 'locked';
  return (
    <>
      <div className="progress" aria-hidden="true" />
      {header}
      <main>
        <article className="reading">
          {privacy?.notice}
          <header className="reading-head">
            <p className="meta">
              {chapter.label && chapter.title ? <span>{chapter.label}</span> : null}
              {shut ? null : <span>{readingTime(chapter.words)}</span>}
              {privacy ? <PrivateLabel open={!shut && !privacy.notice} /> : null}
            </p>
            <h1>{chapter.title || chapter.label || book.title}</h1>
          </header>
          {shut ? privacy.locked : (
            <>
              {narration ? <NarrationPlayer id={narration} /> : null}
              <Prose html={html} className="chapter" />
            </>
          )}
          <nav className="reading-nav" aria-label="Chapters">
            {prev ? <Link rel="prev" href={prev.href}><span>Previous</span>{label(prev)}</Link> : <span />}
            {next
              ? <Link rel="next" href={next.href}><span>Next</span>{label(next)}</Link>
              : <Link href={book.href}><span>That is all so far</span>Back to the contents</Link>}
          </nav>
        </article>
      </main>
    </>
  );
}
