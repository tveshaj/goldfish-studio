import Link from 'next/link';
import type { CSSProperties, ReactNode } from 'react';
import { fontVars, publicItems, publishedHome, shownFonts, shownTheme } from '@/server/home';
import { paragraphs, safeLink } from '@/server/home/sections';
import type { PublicItem } from '@/server/publish';
import { profileName } from '@/server/profiles';
import { siteInfo, siteUrl } from '@/server/site';
import { THEMES } from '@/themes';
import { ReadingHeaderControls } from './reading-header';

// Every public page sits in this: it carries the theme (src/app/themes) and the fonts.
// `draft` marks a page only the writer sees: true for the home page, or the words and link to show.
export async function Site({ children, draft = false }: { children: ReactNode; draft?: boolean | { note: string; href?: string; link?: string } }) {
  const { theme, trying } = await shownTheme();
  const fonts = await shownFonts();
  const name = THEMES.find((t) => t.id === theme)?.name;
  const tryingAny = trying || fonts.trying;
  const banner = draft === true
    ? { note: 'This is your unpublished home page. Readers see the published one.', href: '/', link: 'See the published page' }
    : draft || null;
  return (
    <div className="site" data-theme={theme} style={(await fontVars(theme)) as CSSProperties}>
      {tryingAny || banner ? (
        <p className="preview-bar" role="status">
          {banner ? <span>{banner.note}</span> : null}
          {trying ? <span>You are trying the {name} theme. Readers see the active one.</span> : null}
          {fonts.trying ? <span>You are trying other fonts. Readers see the active ones.</span> : null}
          {banner?.href ? <Link href={banner.href}>{banner.link}</Link> : null}
          {tryingAny ? <a href="/api/gf-studio/site/theme/preview?stop=1">Stop trying {trying && !fonts.trying ? 'it' : 'them'}</a> : null}
        </p>
      ) : null}
      {children}
    </div>
  );
}

// the home page's own parts, linked from the site header
async function homeLinks(): Promise<[string, string][]> {
  const { sections } = await publishedHome();
  const items = await publicItems();
  const links: [string, string][] = [];
  const has = (type: string) => sections.some((s) => s.type === type);
  if (has('articles') && items.some((i) => i.type === 'article')) links.push(['/#writing', 'Writing']);
  if (has('books') && items.some((i) => i.type === 'book')) links.push(['/#books', 'Books']);
  const about = sections.find((s) => s.type === 'about');
  if (about && (paragraphs(about.data.text).length || about.data.image)) links.push(['/#about', String(about.data.heading || '').trim() || 'About']);
  const faq = sections.find((s) => s.type === 'faq');
  if (faq && (faq.data.items as Record<string, unknown>[]).some((e) => String(e.question ?? '').trim())) links.push(['/#faq', 'FAQ']);
  return links;
}

// the hero's button, kept in reach at the top of every page
async function headerButton(): Promise<{ label: string; href: string } | null> {
  const hero = (await publishedHome()).sections.find((s) => s.type === 'hero');
  const label = String(hero?.data.buttonLabel ?? '').trim();
  const href = safeLink(hero?.data.buttonLink);
  return label && href ? { label, href } : null;
}

export async function SiteHeader({ home = false }: { home?: boolean }) {
  const site = await siteInfo();
  const cta = await headerButton();
  return (
    <header className="site-header">
      <Link href="/" className="site-name" aria-current={home ? 'page' : undefined}>{site.title}</Link>
      <nav aria-label="Site">
        {(await homeLinks()).map(([href, name]) => <Link key={href} href={href}>{name}</Link>)}
        <a href="/feed.xml">RSS</a>
        {cta ? <a className="button button-outline header-button" href={cta.href}>{cta.label}</a> : null}
      </nav>
    </header>
  );
}

export async function ReadingHeader({ sharePath, preview = false, book }: {
  sharePath: string | null; preview?: boolean; book?: { href: string };
}) {
  const site = await siteInfo();
  return (
    <ReadingHeaderControls
      siteTitle={site.title} cta={await headerButton()}
      shareUrl={sharePath ? (await siteUrl()) + sharePath : null} preview={preview} book={book}
    />
  );
}

export async function SiteFooter() {
  const site = await siteInfo();
  return (
    <footer className="site-footer">
      <span>© {new Date().getUTCFullYear()} {site.title}</span>
      {site.profiles.length ? (
        <nav className="site-profiles" aria-label={site.authorName ? `${site.authorName} elsewhere` : 'Elsewhere'}>
          {site.profiles.map((p) => <a key={p.url} href={p.url} rel="me noopener">{profileName(p)}</a>)}
        </nav>
      ) : null}
    </footer>
  );
}

// the writer, as search engines are told of them: with their profiles when it is them
export async function authorLd(name: string): Promise<Record<string, unknown>> {
  const site = await siteInfo();
  const writer = site.authorName || site.title;
  const them = !name || name === writer;
  return {
    '@type': 'Person', name: name || writer,
    ...(them && site.authorDescription ? { description: site.authorDescription } : {}),
    ...(them && site.profiles.length ? { sameAs: site.profiles.map((p) => p.url) } : {}),
  };
}

// where a book or article is filed: its categories, then its tags
export function Terms({ item }: { item: Pick<PublicItem, 'categories' | 'tags'> }) {
  if (!item.categories.length && !item.tags.length) return null;
  return (
    <div className="terms">
      {item.categories.length ? (
        <p className="terms-row">
          <span className="terms-name">Filed under</span>
          {item.categories.map((c) => <Link key={c.id} href={c.path} className="term-category">{c.name}</Link>)}
        </p>
      ) : null}
      {item.tags.length ? (
        <p className="terms-row">
          <span className="terms-name">Tags</span>
          {item.tags.map((t) => <Link key={t.slug} href={`/tag/${t.slug}`} className="term-tag">{t.name}</Link>)}
        </p>
      ) : null}
    </div>
  );
}

export function JsonLd({ data }: { data: Record<string, unknown> }) {
  // (a "<" in a title must not be able to close the script)
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, '\\u003c') }} />;
}

// html comes from published_chapters: cleaned to prose markup when it was published
export function Prose({ html, className = '' }: { html: string; className?: string }) {
  return <div className={`prose ${className}`} dangerouslySetInnerHTML={{ __html: html }} />;
}
