import { cookies } from 'next/headers';
import type { Viewport } from 'next';

export async function studioAppearance(): Promise<'light' | 'dark'> {
  const value = (await cookies()).get('goldfish_studio_appearance')?.value;
  return value === 'light' ? 'light' : 'dark';
}

export async function studioViewport(): Promise<Viewport> {
  const appearance = await studioAppearance();
  return { colorScheme: appearance, themeColor: appearance === 'light' ? '#efede8' : '#191919' };
}
