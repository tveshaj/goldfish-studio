import Link from 'next/link';
import type { ReactNode } from 'react';
import type { PublicItem } from '@/server/publish';
import { getPublic, pathOf } from '@/server/publish';
import { paragraphs, safeLink, type Section } from '@/server/home/sections';
import { isoDate, longDate, readingTime, type SiteInfo } from '@/server/site';
import { within, type Category } from '@/server/taxonomy';
import { QuoteCarousel } from './carousel';
import { JsonLd } from './parts';
import { PrivateLabel } from './private';

// The home page's sections. Each has one shape of markup; the theme gives it its look.
// A section with nothing to show is left out.

type Ctx = { site: SiteInfo; items: PublicItem[]; categories: Category[]; anchors: Map<string, string> };
const text = (v: unknown) => String(v ?? '').trim();

function Button({ data, className = 'button' }: { data: Record<string, unknown>; className?: string }) {
  const label = text(data.buttonLabel);
  const href = safeLink(data.buttonLink);
  return label && href ? <a className={className} href={href}>{label}</a> : null;
}

function Paragraphs({ value }: { value: unknown }) {
  return <>{paragraphs(value).map((p, i) => <p key={i}>{p}</p>)}</>;
}

// The small line above, and the larger title under it if there is one: the section's name either way
function Head({ s, fallback }: { s: Section; fallback: string }) {
  const eyebrow = text(s.data.heading) || fallback;
  const title = text(s.data.title);
  if (!title) return <h2 id={`${s.id}-label`} className="section-label">{eyebrow}</h2>;
  return (
    <>
      <p className="section-label sec-eyebrow">{eyebrow}</p>
      <h2 id={`${s.id}-label`} className="sec-title">{title}</h2>
    </>
  );
}

function Box({ s, ctx, kind, band, children }: { s: Section; ctx: Ctx; kind: string; band?: boolean; children: ReactNode }) {
  return (
    <section className={`sec sec-${kind}${band ? ' sec-band' : ''}`} id={ctx.anchors.get(s.id)} aria-labelledby={`${s.id}-label`}>
      {children}
    </section>
  );
}

// its own words only: the site's title is the page's heading (page.tsx), not the hero's
function Hero({ s, ctx }: { s: Section; ctx: Ctx }) {
  const heading = text(s.data.heading);
  const line = text(s.data.line);
  const latest = s.data.latest ? ctx.items.find((i) => i.type === 'article') : undefined;
  const hasButton = text(s.data.buttonLabel) && safeLink(s.data.buttonLink);
  if (!heading && !line && !hasButton && !latest) return null;
  return (
    <section className="sec sec-hero hero" id={ctx.anchors.get(s.id)}>
      {heading ? <h2>{heading}</h2> : null}
      {line ? <p className="sec-line">{line}</p> : null}
      <Button data={s.data} />
      {latest ? (
        <p className="sec-latest">
          <span>Read the latest</span>
          <Link href={pathOf(latest)}>{latest.title}</Link>
        </p>
      ) : null}
    </section>
  );
}

function Story({ s, ctx }: { s: Section; ctx: Ctx }) {
  if (!paragraphs(s.data.text).length) return null;
  return (
    <Box s={s} ctx={ctx} kind="story" band>
      <Head s={s} fallback="The story" />
      <div className="sec-text sec-story-text"><Paragraphs value={s.data.text} /></div>
    </Box>
  );
}

function Articles({ s, ctx }: { s: Section; ctx: Ctx }) {
  const category = text(s.data.category);
  const chosen = ctx.categories.find((c) => String(c.id) === category);
  if (category && !chosen) return null;
  const allowed = chosen ? within(ctx.categories, chosen.id) : null;
  const articles = ctx.items.filter((i) => i.type === 'article' && (!allowed || i.categories.some((c) => allowed.includes(c.id))))
    .slice(0, Number(s.data.count) || 6);
  if (!articles.length) return null;
  return (
    <Box s={s} ctx={ctx} kind="articles">
      <Head s={s} fallback={chosen ? chosen.name : 'Writing'} />
      <ol className="article-list">
        {articles.map((p) => (
          <li key={p.slug}>
            <Link href={pathOf(p)}>
              <span className="article-meta">
                <time dateTime={isoDate(p.firstAt)}>{longDate(p.firstAt)}</time>
                {p.locked ? <PrivateLabel /> : (
                  <>
                    <span>{readingTime(p.words)}</span>
                    <span>{p.words.toLocaleString('en-GB')} words</span>
                  </>
                )}
              </span>
              <span className="article-title">{p.title}</span>
              {p.excerpt ? <span className="article-excerpt">{p.excerpt}</span> : null}
            </Link>
          </li>
        ))}
      </ol>
      {chosen ? <p className="sec-more"><Link href={chosen.path}>More in {chosen.name}</Link></p> : null}
    </Box>
  );
}

function Books({ s, ctx }: { s: Section; ctx: Ctx }) {
  const books = ctx.items.filter((i) => i.type === 'book');
  if (!books.length) return null;
  return (
    <Box s={s} ctx={ctx} kind="books">
      <Head s={s} fallback="Books" />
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
    </Box>
  );
}

function About({ s, ctx }: { s: Section; ctx: Ctx }) {
  const image = text(s.data.image);
  if (!paragraphs(s.data.text).length && !image) return null;
  return (
    <Box s={s} ctx={ctx} kind="about" band>
      <div className={image ? 'sec-about-body with-image' : 'sec-about-body'}>
        {image ? <img src={`/media/${image}`} alt="" loading="lazy" /> : null}
        <div className="sec-about-words">
          <Head s={s} fallback="About" />
          <div className="sec-text"><Paragraphs value={s.data.text} /></div>
          <Button data={s.data} className="button button-outline" />
          {text(s.data.note) ? <p className="sec-note">{text(s.data.note)}</p> : null}
        </div>
      </div>
    </Box>
  );
}

function Testimonials({ s, ctx }: { s: Section; ctx: Ctx }) {
  const entries = (Array.isArray(s.data.items) ? s.data.items : []) as Record<string, unknown>[];
  const said = entries.filter((e) => text(e.quote));
  if (!said.length) return null;
  const quotes = said.map((e, i) => (
    <li key={i}>
      <figure>
        <span className="sec-mark" aria-hidden="true">“</span>
        <blockquote><Paragraphs value={e.quote} /></blockquote>
        {text(e.name) || text(e.source) ? (
          <figcaption>
            {text(e.name) ? <span className="sec-who">{text(e.name)}</span> : null}
            {text(e.name) && text(e.source) ? ', ' : null}
            {text(e.source) ? <span className="sec-where">{text(e.source)}</span> : null}
          </figcaption>
        ) : null}
      </figure>
    </li>
  ));
  return (
    <Box s={s} ctx={ctx} kind="testimonials">
      <Head s={s} fallback="Praise" />
      {said.length > 3
        ? <QuoteCarousel label={text(s.data.title) || text(s.data.heading) || 'Praise'}>{quotes}</QuoteCarousel>
        : <ul className="sec-quotes">{quotes}</ul>}
    </Box>
  );
}

async function Featured({ s, ctx }: { s: Section; ctx: Ctx }) {
  const item = ctx.items.find((i) => i.bookId === s.data.item);
  if (!item) return null;
  const blurb = item.blurb || item.excerpt;
  // a book opens at its first chapter (a part is a heading, not a page)
  const first = item.type === 'book' ? (await getPublic('book', item.slug))?.list.find((c) => c.kind !== 'part') : undefined;
  const facts = item.type === 'book'
    ? [item.chapters === 1 ? '1 chapter' : `${item.chapters} chapters`, readingTime(item.words)]
    : [longDate(item.firstAt), readingTime(item.words)];
  return (
    <section className="sec sec-featured" id={ctx.anchors.get(s.id)} aria-labelledby={`${s.id}-label`}>
      <div className={item.cover ? 'sec-feature with-cover' : 'sec-feature'}>
        {item.cover ? <img src={item.cover} alt={`Cover of ${item.title}`} width={400} height={640} loading="lazy" /> : null}
        <div className="sec-feature-text">
          <p className="sec-kicker">{text(s.data.eyebrow) || (item.type === 'book' ? 'Book' : 'Writing')}</p>
          <h2 id={`${s.id}-label`}>{item.title}</h2>
          {item.subtitle ? <p className="subtitle">{item.subtitle}</p> : null}
          <p className="sec-facts">{facts.join(' · ')}</p>
          {blurb ? <p className="sec-blurb">{blurb}</p> : null}
          <p className="sec-buttons">
            <Link className="button" href={first ? pathOf(item, first) : pathOf(item)}>
              {item.type === 'book' ? (first?.label === 'Chapter 1' ? 'Read chapter one' : 'Start reading') : 'Read'}
            </Link>
            <Button data={s.data} className="button button-outline" />
          </p>
        </div>
      </div>
    </section>
  );
}

function Quote({ s, ctx }: { s: Section; ctx: Ctx }) {
  if (!paragraphs(s.data.text).length) return null;
  return (
    <section className="sec sec-quote" id={ctx.anchors.get(s.id)}>
      <figure>
        <blockquote><Paragraphs value={s.data.text} /></blockquote>
        {text(s.data.attribution) ? <figcaption>{text(s.data.attribution)}</figcaption> : null}
      </figure>
    </section>
  );
}

function Faq({ s, ctx }: { s: Section; ctx: Ctx }) {
  const entries = (Array.isArray(s.data.items) ? s.data.items : []) as Record<string, unknown>[];
  const asked = entries.filter((e) => text(e.question) && paragraphs(e.answer).length);
  if (!asked.length) return null;
  return (
    <Box s={s} ctx={ctx} kind="faq">
      <Head s={s} fallback="Before you ask" />
      <div className="sec-faq-list">
        {asked.map((e, i) => (
          <details key={i} open={i === 0}>
            <summary>{text(e.question)}</summary>
            <div className="sec-faq-answer"><Paragraphs value={e.answer} /></div>
          </details>
        ))}
      </div>
      <JsonLd data={{
        '@context': 'https://schema.org', '@type': 'FAQPage',
        mainEntity: asked.map((e) => ({ '@type': 'Question', name: text(e.question), acceptedAnswer: { '@type': 'Answer', text: paragraphs(e.answer).join('\n\n') } })),
      }} />
    </Box>
  );
}

function Cta({ s, ctx }: { s: Section; ctx: Ctx }) {
  const heading = text(s.data.heading);
  const hasButton = text(s.data.buttonLabel) && safeLink(s.data.buttonLink);
  if (!heading && !paragraphs(s.data.text).length && !hasButton) return null;
  return (
    <section className="sec sec-cta" id={ctx.anchors.get(s.id)}>
      <div className="sec-cta-box">
        {heading ? <h2>{heading}</h2> : null}
        <Paragraphs value={s.data.text} />
        <Button data={s.data} />
      </div>
    </section>
  );
}

const KINDS: Record<string, (p: { s: Section; ctx: Ctx }) => ReactNode | Promise<ReactNode>> = {
  hero: Hero, story: Story, articles: Articles, books: Books, about: About, testimonials: Testimonials, featured: Featured, quote: Quote, faq: Faq, cta: Cta,
};
// the first of a kind answers to the address the site's header links to
const ANCHORS: Record<string, string> = { story: 'story', articles: 'writing', books: 'books', about: 'about', testimonials: 'praise', faq: 'faq' };

export function HomeSections({ sections, site, items, categories }: { sections: Section[]; site: SiteInfo; items: PublicItem[]; categories: Category[] }) {
  const anchors = new Map<string, string>();
  for (const s of sections) {
    const name = ANCHORS[s.type];
    if (name && ![...anchors.values()].includes(name)) anchors.set(s.id, name);
  }
  const ctx: Ctx = { site, items, categories, anchors };
  return <>{sections.map((s) => { const Kind = KINDS[s.type]; return Kind ? <Kind key={s.id} s={s} ctx={ctx} /> : null; })}</>;
}
