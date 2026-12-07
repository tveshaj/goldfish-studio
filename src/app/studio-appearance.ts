import { cookies } from 'next/headers';
import type { Metadata, Viewport } from 'next';

// The tab icon sits on the browser's chrome, which follows the device, not the studio preference.
export const studioIcons: Metadata['icons'] = {
  icon: [
    { url: '/brand/goldfish-icon-on-light.svg', type: 'image/svg+xml', media: '(prefers-color-scheme: light)' },
    { url: '/brand/goldfish-icon-on-dark.svg', type: 'image/svg+xml', media: '(prefers-color-scheme: dark)' },
  ],
};

export function studioLogo(appearance: 'light' | 'dark') {
  return `/brand/goldfish-logo-on-${appearance}.svg`;
}

export async function studioAppearance(): Promise<'light' | 'dark'> {
  const value = (await cookies()).get('goldfish_studio_appearance')?.value;
  return value === 'light' ? 'light' : 'dark';
}

export async function studioViewport(): Promise<Viewport> {
  const appearance = await studioAppearance();
  return { colorScheme: appearance, themeColor: appearance === 'light' ? '#efede8' : '#191919' };
}
