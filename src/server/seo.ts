// Search & sharing: what a page says about itself to search engines and link
// previews. The title is never asked for: each page's own makes it (meta.ts).

export interface Seo {
  description: string;
  /** a site_media id: the picture a shared link shows */
  image: string;
  imageAlt: string;
  noindex: boolean;
}

export const SEO_LIMITS = { description: 300, imageAlt: 200 };
export const EMPTY_SEO: Seo = { description: '', image: '', imageAlt: '', noindex: false };
export const MEDIA_ID = /^[a-f0-9]{32}$/;

const line = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

export function cleanSeo(raw: unknown): Seo {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    description: line(r.description, SEO_LIMITS.description),
    image: typeof r.image === 'string' && MEDIA_ID.test(r.image) ? r.image : '',
    imageAlt: line(r.imageAlt, SEO_LIMITS.imageAlt),
    noindex: r.noindex === true,
  };
}
