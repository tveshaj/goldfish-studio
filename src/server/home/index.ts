import { cookies } from 'next/headers';
import { cache } from 'react';
import { isWriter } from '@/server/auth';
import { db } from '@/server/db/client';
import { listPublic, categoryTree } from '@/server/publish';
import { DEFAULT_TEXT_FONT, isFont, isTheme, SANS_FONTS, SITE_FONTS, THEMES } from '@/themes';
import { createHome } from './store';

export const home = () => createHome(db());

export const PREVIEW_COOKIE = 'goldfish_theme_preview';

// what a page shows, asked once however many parts of it ask (React's request cache)
export const publicItems = cache(listPublic);
export const publicCategories = cache(categoryTree);
export const publishedHome = cache(() => home().published());

// The theme on the page: the active one, or one the writer is trying out (Site → Theme → Preview)
export const shownTheme = cache(async (): Promise<{ theme: string; trying: boolean }> => {
  const active = await home().theme();
  const trying = (await cookies()).get(PREVIEW_COOKIE)?.value;
  if (isTheme(trying) && trying !== active && (await isWriter())) return { theme: trying, trying: true };
  return { theme: active, trying: false };
});

// The faces a page wears, as CSS variables: the writer's text and heading fonts, else
// the one they write in, else the theme's. Small labels take the heading font when it is a sans.
export const fontVars = cache(async (theme: string): Promise<Record<string, string>> => {
  const f = { ...(await home().fonts()), ...(await shownFonts()).fonts };
  const text = f.text ?? f.writing ?? DEFAULT_TEXT_FONT;
  const own = THEMES.find((t) => t.id === theme)?.headingFont ?? 'text';
  const heading = f.heading ?? (own === 'text' ? text : own);
  const vars: Record<string, string> = { '--book': SITE_FONTS[text], '--display': SITE_FONTS[heading] };
  if (SANS_FONTS.includes(heading)) vars['--ui'] = SITE_FONTS[heading];
  return vars;
});

export const FONTS_PREVIEW_COOKIE = 'goldfish_fonts_preview';

// Fonts the writer is trying out (Site → Theme → Fonts → Preview): null for one left to its default
export const shownFonts = cache(async (): Promise<{ fonts: { text?: string | null; heading?: string | null }; trying: boolean }> => {
  const raw = (await cookies()).get(FONTS_PREVIEW_COOKIE)?.value;
  if (!raw || !(await isWriter())) return { fonts: {}, trying: false };
  try {
    const v = JSON.parse(raw);
    const pick = (x: unknown) => (isFont(x) ? x : null);
    return { fonts: { text: pick(v.text), heading: pick(v.heading) }, trying: true };
  } catch {
    return { fonts: {}, trying: false };
  }
});
