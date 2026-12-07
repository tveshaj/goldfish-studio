import type { Metadata } from 'next';
import { siteInfo } from '@/server/site';
import './globals.css';
import './themes/ink.css';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const site = await siteInfo();
  const icon = site.icon ? `/media/${site.icon}` : '/site-icon';
  return {
    title: site.title, description: site.description,
    icons: { icon, apple: site.icon ? icon : undefined },
    robots: site.noindex ? { index: false, follow: true } : undefined,
  };
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        {/* the site's own fonts (src/themes.ts SITE_FONTS) */}
        <link rel="stylesheet" href="/site-fonts/faces.css" precedence="default" />
      </head>
      <body>{children}</body>
    </html>
  );
}
