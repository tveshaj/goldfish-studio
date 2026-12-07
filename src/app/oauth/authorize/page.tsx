import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import brand from '@/brand.json';
import { mcpEnabled, origin, transportAllowed } from '@/server/mcp/core';
import { checkAuthorize, errorRedirect, startConsent } from '@/server/mcp/oauth';
import { studioIcons, studioViewport } from '../../studio-appearance';
import { Bounce, requireWriter } from '../bounce';
import { Consent } from '../consent';
import { Notice, OAuthShell } from '../shell';

export const metadata: Metadata = { title: { absolute: `Connect an app — ${brand.name}` }, robots: { index: false, follow: false }, icons: studioIcons };
export const dynamic = 'force-dynamic';
export const generateViewport = studioViewport;

type Query = Record<string, string | undefined>;

export default async function AuthorizePage({ searchParams }: { searchParams: Promise<Query> }) {
  const q = Object.fromEntries(Object.entries(await searchParams).filter(([, v]) => typeof v === 'string')) as Query;
  const base = await origin();
  if (q.error === 'expired' || q.error === 'session') {
    return <OAuthShell><Notice title="This sign-in page has expired">Go back to the app and connect again.</Notice></OAuthShell>;
  }
  if (!transportAllowed(base)) {
    return <OAuthShell><Notice title="Connections need HTTPS">This studio is served over plain HTTP, so apps can’t connect to it safely.</Notice></OAuthShell>;
  }
  if (!(await mcpEnabled())) {
    return <OAuthShell><Notice title="AI connections are off">Turn them on in Studio → Connected apps, then connect the app again.</Notice></OAuthShell>;
  }
  const checked = await checkAuthorize(q, base);
  if (!checked.ok) {
    if (!checked.fatal && checked.redirectUri) redirect(errorRedirect(checked.redirectUri, checked.error, checked.description, checked.state, base));
    return <OAuthShell><Notice title="This app can’t connect">{checked.description}</Notice></OAuthShell>;
  }
  if ((await requireWriter('/oauth/authorize', q)) === 'bounce') return <OAuthShell><Bounce path="/oauth/authorize" query={q} /></OAuthShell>;
  const r = checked.request;
  const token = await startConsent({ mode: 'code', clientId: r.clientId, clientName: r.clientName, redirectUri: r.redirectUri, state: r.state, challenge: r.challenge, scope: r.scope, resource: r.resource });
  let returnTo = r.redirectUri;
  try { const u = new URL(r.redirectUri); returnTo = u.protocol.startsWith('http') ? u.host : u.protocol.replace(':', ''); } catch { /* shown as given */ }
  return <OAuthShell><Consent token={token} clientName={r.clientName} scope={r.scope} returnTo={returnTo} /></OAuthShell>;
}
