import type { Metadata } from 'next';
import { isWriter } from '@/server/auth';
import { home, publicCategories, publicItems, publishedHome } from '@/server/home';
import { pageMetadata, titled } from '@/server/meta';
import { siteInfo, siteUrl } from '@/server/site';
import { authorLd, JsonLd, Site, SiteFooter, SiteHeader } from './_site/parts';
import { HomeSections } from './_site/sections';

export const dynamic = 'force-dynamic';

// what it says to search engines and shared links is the site's own (Site → General)
export async function generateMetadata(): Promise<Metadata> {
  const site = await siteInfo();
  return pageMetadata({ title: titled(site.title, site.tagline), description: site.description, path: '/', feed: '/feed.xml' });
}

// ?preview=1, for the writer: the home page as it stands in the studio, not yet published
export default async function Home({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const draft = (await searchParams).preview === '1' && (await isWriter());
  const site = await siteInfo();
  const items = await publicItems();
  const live = await publishedHome();
  const { sections } = draft ? await home().state() : live;
  const base = await siteUrl();
  return (
    <Site draft={draft}>
      <SiteHeader home />
      <main>
        {/* the page's heading, for search engines and screen readers */}
        <h1 className="visually-hidden">{site.title}</h1>
        <HomeSections sections={sections} site={site} items={items} categories={await publicCategories()} />
        {items.length === 0 && !live.custom && !draft ? (
          <p className="soft">A permanent home for the writing is being prepared. It will open here.</p>
        ) : null}
      </main>
      <SiteFooter />
      <JsonLd data={{
        '@context': 'https://schema.org', '@type': 'WebSite', name: site.title, url: base + '/',
        description: site.description || undefined, author: await authorLd(''),
      }} />
    </Site>
  );
}
