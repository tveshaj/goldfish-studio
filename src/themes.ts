// The theme a site wears: a stylesheet over the one set of markup every page
// has (src/app/globals.css is Paper; each other theme is a file in src/app/themes).
// A new theme is one more file here and one more line below.

import siteFonts from './site-fonts.json';

export interface Theme {
  id: string;
  name: string;
  description: string;
  /** page, ink, accent: drawn as the theme's card in the studio */
  swatch: [string, string, string];
  /** its headings, until the writer chooses: a font below, or the text's own */
  headingFont: string | 'text';
}

export const THEMES: Theme[] = [
  { id: 'paper', name: 'Paper', description: 'Warm paper, a book face throughout, quiet rules between things. Made for long reading.', swatch: ['#f6f2ea', '#23201b', '#8a5a2b'], headingFont: 'text' },
  { id: 'ink', name: 'Ink', description: 'A dark page with clean sans-serif headings and a brass accent. The writing keeps its book face.', swatch: ['#121314', '#ebe7df', '#e0b872'], headingFont: 'Jost' },
];

export const DEFAULT_THEME = 'paper';
export const isTheme = (id: unknown): id is string => typeof id === 'string' && THEMES.some((t) => t.id === id);

// NEO's writing fonts: its writing-font menu (vendor/neo/app/menu.js, BODY_FONTS), the same stacks.
// Neither the site nor the studio uses them: see SITE_FONTS.
export const NEO_FONTS: Record<string, string> = {
  'Georgia': 'Georgia, "Times New Roman", serif',
  'Palatino': '"Palatino", "Palatino Linotype", serif',
  'Baskerville': 'Baskerville, "Baskerville Old Face", Georgia, serif',
  'Hoefler Text': '"Hoefler Text", Georgia, serif',
  'Iowan Old Style': '"Iowan Old Style", Georgia, serif',
  'Cambria': 'Cambria, Georgia, serif',
  'Constantia': 'Constantia, Georgia, serif',
  'Jost': '"Jost", "Avenir Next", "Helvetica Neue", Arial, sans-serif',
  'iA Writer Quattro': '"iA Writer Quattro", "Helvetica Neue", Arial, sans-serif',
};

// The fonts, for the site and the studio alike (src/site-fonts.json; scripts/build-studio.mjs puts
// the same list in the editor's Format menu): openly licensed and served by the site itself
// (public/site-fonts), so the writer and every reader see the same page whatever their device has.
// Each stands for one of NEO's own (Apple's or Microsoft's, which a website cannot carry): Gelasio,
// Loggia, Caladea and Fidela are drawn to the same measurements as Georgia, Palatino, Cambria and
// Constantia; the rest are near in look.
export const SITE_FONTS: Record<string, string> = siteFonts.fonts;
/** the site's font for each of NEO's (and for those NEO offers on Linux) */
export const SITE_FONT_FOR: Record<string, string> = siteFonts.for;
export const SANS_FONTS = ['Jost', 'iA Writer Quattro'];
// the editor's own first choice, where the writer has none
export const DEFAULT_TEXT_FONT = Object.keys(SITE_FONTS)[0];
export const isFont = (name: unknown): name is string => typeof name === 'string' && Object.hasOwn(SITE_FONTS, name);
/** a site font, from one of its own names or (as kept before) one of NEO's */
export const siteFont = (name: unknown): string | null =>
  isFont(name) ? name : typeof name === 'string' && Object.hasOwn(SITE_FONT_FOR, name) ? SITE_FONT_FOR[name] : null;
