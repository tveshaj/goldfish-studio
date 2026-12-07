import Link from 'next/link';
import type { CSSProperties, ReactNode } from 'react';
import { analyticsEnabled } from '@/server/analytics/store';
import { hasWriterCookie } from '@/server/analytics/privacy';
import { fontVars, publicItems, shownFonts, shownTheme } from '@/server/home';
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
  const track = !banner && !tryingAny && !(await hasWriterCookie()) && await analyticsEnabled();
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
      {track ? <script defer src="/analytics.js" /> : null}
    </div>
  );
}

// archive links shown in the site header, depending on what is published
async function archiveLinks(): Promise<['/articles' | '/books', string][]> {
  const items = await publicItems();
  const links: ['/articles' | '/books', string][] = [];
  if (items.some((i) => i.type === 'article')) links.push(['/articles', 'Articles']);
  if (items.some((i) => i.type === 'book')) links.push(['/books', 'Books']);
  return links;
}

export async function SiteHeader({ home = false, current }: { home?: boolean; current?: '/articles' | '/books' }) {
  const site = await siteInfo();
  const links = await archiveLinks();
  return (
    <header className="site-header">
      <Link href="/" className="site-name" aria-current={home ? 'page' : undefined}>{site.title}</Link>
      {links.length ? (
        <nav aria-label="Site">
          {links.map(([href, name]) => (
            <Link key={href} href={href} aria-current={current === href ? 'page' : undefined}>{name}</Link>
          ))}
        </nav>
      ) : null}
    </header>
  );
}

export async function ReadingHeader({ sharePath, preview = false, book }: {
  sharePath: string | null; preview?: boolean; book?: { href: string };
}) {
  const site = await siteInfo();
  return (
    <ReadingHeaderControls
      siteTitle={site.title}
      shareUrl={sharePath ? (await siteUrl()) + sharePath : null} preview={preview} book={book}
    />
  );
}

const PLATFORM_ICONS: Record<string, string> = {
  facebook: 'facebook',
  github: 'github',
  instagram: 'instagram',
  linkedin: 'linkedin',
  youtube: 'youtube',
  website: 'globe',
};

export async function SiteFooter() {
  const site = await siteInfo();
  const hasLinks = Boolean(site.email || site.phone || site.profiles.length);
  return (
    <footer className="site-footer">
      <span className="site-legal">
        <span>© {new Date().getUTCFullYear()} {site.title}</span>
        <Link href="/privacy">Privacy policy</Link>
      </span>
      {hasLinks ? (
        <nav className="site-profiles" aria-label={site.authorName ? `${site.authorName} elsewhere` : 'Elsewhere'}>
          {site.email ? (
            <a href={`mailto:${site.email}`} className="site-profile-link" aria-label={`Email ${site.email}`} title={site.email}>
              <span className="site-profile-icon" style={{ '--site-icon': 'url("/site-icons/mail.svg")' } as CSSProperties} aria-hidden="true" />
            </a>
          ) : null}
          {site.phone ? (
            <a href={`tel:${site.phone.replace(/[^\d+]/g, '')}`} className="site-profile-link" aria-label={`Phone ${site.phone}`} title={site.phone}>
              <span className="site-profile-icon" style={{ '--site-icon': 'url("/site-icons/phone.svg")' } as CSSProperties} aria-hidden="true" />
            </a>
          ) : null}
          {site.profiles.map((p) => {
            const name = profileName(p);
            const brandIcon = PLATFORM_ICONS[p.platform];
            const icon = brandIcon ?? 'link';
            return (
              <a
                key={p.url}
                href={p.url}
                rel="me noopener"
                className="site-profile-link"
                aria-label={brandIcon ? name : undefined}
                title={name}
              >
                <span className="site-profile-icon" style={{ '--site-icon': `url("/site-icons/${icon}.svg")` } as CSSProperties} aria-hidden="true" />
                {brandIcon ? null : <span>{name}</span>}
              </a>
            );
          })}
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
