import type { Metadata } from 'next';
import { analyticsEnabled } from '@/server/analytics/store';
import { pageMetadata, titled } from '@/server/meta';
import { siteInfo, siteUrl } from '@/server/site';
import { JsonLd, Site, SiteFooter, SiteHeader } from '../_site/parts';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const site = await siteInfo();
  return pageMetadata({
    title: titled('Privacy policy', site.title),
    path: '/privacy',
    description: `What ${site.title} collects when you read it, and why.`,
  });
}

// One plain policy for every Goldfish site, kept true to how the site is set up.
export default async function PrivacyPage() {
  const [site, counting, base] = await Promise.all([siteInfo(), analyticsEnabled(), siteUrl()]);
  const owner = site.authorName || site.title;
  const operator = site.authorName ? `, which is owned and run by ${site.authorName}` : '';
  return (
    <Site>
      <SiteHeader />
      <main>
        <header className="archive-head">
          <p className="section-label">{site.title}</p>
          <h1>Privacy policy</h1>
        </header>
        <div className="prose policy">
          <p>This privacy policy applies to {site.title} (“this site”){operator}. It explains what is collected when you read this site, and why. In short: very little.</p>

          <h2>What is collected</h2>
          {counting ? (
            <>
              <p>To learn which writing is read, the site counts visits itself. For each page you open on this site, it records the page’s address without anything after a ? or #, the name of the website that linked you here, and your approximate country. If you click a link on this site that leads to another website, it records only that website’s name, such as example.com. That name is taken from the link’s address as it already appears on this site, at the moment of the click and before you leave. No information is requested from, or received from, the other website.</p>
              <p>Analytics does not record your name, email address, IP address or anything you type, and it cannot see what you do on other websites.</p>
            </>
          ) : <p>The site does not collect analytics about your visit.</p>}

          {counting ? (
            <>
              <h2>How visitors are counted</h2>
              <p>To count unique visitors without identifying you, your IP address and browser details are combined with a secret that changes every month and turned into a one-way code. Analytics does not store the address itself, does not use the code to identify you, and cannot link codes across months. Visit records are deleted after 13 months.</p>
            </>
          ) : null}

          <h2>Cookies</h2>
          <p>This site does not set cookies for readers or store anything in your browser. A cookie is used only when {owner} signs in to manage the site.</p>

          {counting ? (
            <>
              <h2>Your choices</h2>
              <p>Nothing is counted if your browser sends a Do Not Track or Global Privacy Control signal, or if JavaScript is turned off.</p>
            </>
          ) : null}

          <h2>Sharing</h2>
          <p>Your information is not sold or shared with advertisers. It is stored with the site’s hosting provider, which, like any web host, may keep short-term technical logs, such as IP addresses, to run and secure the site.</p>

          {site.email || site.phone || site.profiles.length ? (
            <>
              <h2>Questions</h2>
              {site.email
                ? <p>For questions about this page or your information, email <a href={`mailto:${site.email}`}>{site.email}</a>.</p>
                : <p>For questions about this page or your information, contact {owner} through the links at the bottom of this page.</p>}
            </>
          ) : null}

          <h2>Changes</h2>
          <p>This page may be updated when the site changes. The current version is always here.</p>
        </div>
      </main>
      <SiteFooter />
      <JsonLd data={{ '@context': 'https://schema.org', '@type': 'WebPage', name: 'Privacy policy', url: `${base}/privacy` }} />
    </Site>
  );
}
