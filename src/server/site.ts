import { headers } from 'next/headers';
import { cache } from 'react';
import brand from '@/brand.json';
import { readAccount } from '@/server/account';
import { readProfiles, type Profile } from '@/server/profiles';
import { readSettings } from '@/server/settings';

export interface SiteInfo {
  title: string; description: string;
  /** site_media ids: the picture a shared link shows when its page has none, and the browser-tab icon */
  image: string; imageAlt: string; icon: string;
  /** derived from Studio → Profile → Name */
  authorName: string;
  /** optional contact details shown alongside links in the footer */
  email: string; phone: string;
  /** the writer's pages elsewhere (src/server/profiles.ts) */
  profiles: Profile[];
  /** keep AI companies' crawlers out (robots.txt); on unless turned off */
  blockAi: boolean;
  /** the whole site hidden from search engines */
  noindex: boolean;
}

const MEDIA = /^[a-f0-9]{32}$/;

// The site's name as the Site tab has it; src/brand.json until it has been set there
export const siteInfo = cache(async (): Promise<SiteInfo> => {
  const none = { image: '', imageAlt: '', icon: '', authorName: '', email: '', phone: '', profiles: [], blockAi: true, noindex: false };
  // (a build has no database to ask)
  if (!process.env.DATABASE_URL) return { ...brand.site, ...none };
  const [s, account] = await Promise.all([readSettings(), readAccount().catch(() => null)]);
  return {
    title: s.site_title || brand.site.title,
    description: s.site_description ?? brand.site.description,
    image: MEDIA.test(s.site_image ?? '') ? s.site_image : '',
    imageAlt: s.site_image_alt ?? '',
    icon: MEDIA.test(s.site_icon ?? '') ? s.site_icon : '',
    authorName: account?.name ?? '',
    email: s.contact_email ?? '',
    phone: s.contact_phone ?? '',
    profiles: readProfiles(s.author_profiles),
    blockAi: s.block_ai !== '0',
    noindex: s.site_noindex === '1',
  };
});

// where the site lives, for the links in feeds and the sitemap
export async function siteUrl(): Promise<string> {
  if (process.env.SITE_URL) return process.env.SITE_URL.replace(/\/+$/, '');
  const h = await headers();
  const host = h.get('x-forwarded-host') ?? h.get('host') ?? 'localhost:3000';
  const proto = h.get('x-forwarded-proto') ?? (/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) ? 'http' : 'https');
  return `${proto}://${host}`;
}

export const longDate = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
export const isoDate = (d: Date) => d.toISOString().slice(0, 10);
export const readingTime = (words: number) => `${Math.max(1, Math.round(words / 230))} min read`;

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export interface FeedItem { title: string; url: string; html: string; summary: string; at: Date }

export function rss(feed: { title: string; description: string; url: string; self: string; items: FeedItem[] }): Response {
  const items = feed.items.map((i) => `
    <item>
      <title>${xml(i.title)}</title>
      <link>${xml(i.url)}</link>
      <guid isPermaLink="true">${xml(i.url)}</guid>
      <pubDate>${i.at.toUTCString()}</pubDate>
      <description>${xml(i.summary)}</description>
      <content:encoded><![CDATA[${i.html.replace(/]]>/g, ']]]]><![CDATA[>')}]]></content:encoded>
    </item>`).join('');
  const body = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${xml(feed.title)}</title>
    <link>${xml(feed.url)}</link>
    <description>${xml(feed.description)}</description>
    <language>en</language>
    <atom:link href="${xml(feed.self)}" rel="self" type="application/rss+xml" />${items}
  </channel>
</rss>
`;
  return new Response(body, { headers: { 'Content-Type': 'application/rss+xml; charset=utf-8', 'Cache-Control': 'public, max-age=300' } });
}
