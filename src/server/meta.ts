import type { Metadata } from 'next';
import { siteInfo, siteUrl } from './site';

// What every public page says about itself to search engines and link previews.
// The title is made from the page's own (never typed in): "Title — Site".

export const titled = (...parts: string[]) => parts.map((p) => p.trim()).filter(Boolean).join(' — ');

export interface PageMeta {
  title: string;
  description: string;
  path: string;
  /** a path on this site; left out, the site's picture */
  image?: string | null;
  imageAlt?: string;
  noindex?: boolean;
  type?: 'website' | 'article' | 'book';
  feed?: string;
  published?: Date;
  modified?: Date;
  tags?: string[];
}

export async function pageMetadata(m: PageMeta): Promise<Metadata> {
  const site = await siteInfo();
  const base = await siteUrl();
  const url = base + m.path;
  const picture = m.image ?? (site.image ? `/media/${site.image}` : null);
  const alt = (m.image ? m.imageAlt : site.imageAlt) || undefined;
  const images = picture ? [{ url: base + picture, alt }] : undefined;
  const description = m.description || site.description;
  return {
    title: { absolute: m.title },
    description,
    alternates: { canonical: url, types: m.feed ? { 'application/rss+xml': base + m.feed } : undefined },
    robots: m.noindex || site.noindex ? { index: false, follow: true } : undefined,
    openGraph: {
      type: m.type ?? 'website', title: m.title, description, url, siteName: site.title, images,
      ...(m.type === 'article' ? { publishedTime: m.published?.toISOString(), modifiedTime: m.modified?.toISOString(), tags: m.tags } : {}),
      ...(m.type === 'book' ? { tags: m.tags } : {}),
    },
    twitter: { card: images ? 'summary_large_image' : 'summary', title: m.title, description, images },
  };
}
