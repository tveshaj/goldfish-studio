import type { Metadata } from 'next';
import { headers } from 'next/headers';
import brand from '@/brand.json';
import { clientIpOf, mcpEnabled, origin, transportAllowed } from '@/server/mcp/core';
import { findDevice, normalizeUserCode, OAuthError, startConsent } from '@/server/mcp/oauth';
import { studioIcons, studioViewport } from '../../../studio-appearance';
import { Bounce, requireWriter } from '../../bounce';
import { Consent } from '../../consent';
import { Notice, OAuthShell } from '../../shell';

export const metadata: Metadata = { title: { absolute: `Connect a device — ${brand.name}` }, robots: { index: false, follow: false }, icons: studioIcons };
export const dynamic = 'force-dynamic';
export const generateViewport = studioViewport;

type Query = Record<string, string | undefined>;

// RFC 8628's verification page: the writer types the code their terminal shows
export default async function DeviceVerifyPage({ searchParams }: { searchParams: Promise<Query> }) {
  const q = Object.fromEntries(Object.entries(await searchParams).filter(([, v]) => typeof v === 'string')) as Query;
  if (!transportAllowed(await origin()) || !(await mcpEnabled())) {
    return <OAuthShell><Notice title="AI connections are off">Turn them on in Studio → Connected apps, then start again in the app.</Notice></OAuthShell>;
  }
  if (q.done) {
    const app = (q.app ?? 'The app').slice(0, 80);
    return (
      <OAuthShell>
        {q.done === 'approved'
          ? <Notice title={`${app} is connected`}>You can close this page and go back to it.</Notice>
          : <Notice title={`${app} was not connected`}>You said no. You can close this page.</Notice>}
      </OAuthShell>
    );
  }
  if ((await requireWriter('/oauth/device/verify', q)) === 'bounce') return <OAuthShell><Bounce path="/oauth/device/verify" query={q} /></OAuthShell>;
  let problem = '';
  if (q.code) {
    try {
      const h = await headers();
      const device = await findDevice(q.code, clientIpOf(new Request('http://x', { headers: h })));
      const token = await startConsent({ mode: 'device', clientId: device.clientId, clientName: device.clientName, scope: device.scope, deviceHash: device.deviceHash });
      return <OAuthShell><Consent token={token} clientName={device.clientName} scope={device.scope} device={normalizeUserCode(q.code)} /></OAuthShell>;
    } catch (err) {
      if (!(err instanceof OAuthError)) throw err;
      problem = err.message;
    }
  }
  return (
    <OAuthShell>
      <h1 className="gs-oauth-title">Connect a device</h1>
      <p className="gs-oauth-hint">Enter the code your app is showing.</p>
      <form className="gs-oauth-enter" method="get" action="/oauth/device/verify">
        <input className="gs-oauth-code" name="code" defaultValue={q.code ?? ''} placeholder="ABCD-EFGH" aria-label="Code" autoComplete="off" autoCapitalize="characters" spellCheck={false} required autoFocus />
        {problem ? <p className="error" role="alert">{problem}</p> : null}
        <button type="submit">Continue</button>
      </form>
    </OAuthShell>
  );
}
