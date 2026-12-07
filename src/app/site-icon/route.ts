import { home } from '@/server/home';
import { siteInfo } from '@/server/site';
import { THEMES } from '@/themes';

export const dynamic = 'force-dynamic';

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// The browser-tab icon until the writer gives one: the site's first letter, in the theme's colours
export async function GET() {
  const site = await siteInfo();
  const active = await home().theme();
  const [paper, ink] = (THEMES.find((t) => t.id === active) ?? THEMES[0]).swatch;
  const letter = xml([...site.title.trim()][0]?.toUpperCase() ?? 'S');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="${ink}"/><text x="32" y="44" text-anchor="middle" font-family="Georgia, serif" font-size="38" fill="${paper}">${letter}</text></svg>`;
  return new Response(svg, { headers: { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'public, max-age=300' } });
}
