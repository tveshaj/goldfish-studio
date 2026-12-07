import type { Metadata } from 'next';
import brand from '@/brand.json';
import { mcpEnabled, origin, transportAllowed } from '@/server/mcp/core';
import { linkFor } from '@/server/mcp/tools/pictures';
import { studioIcons, studioViewport } from '../../studio-appearance';
import { Notice, OAuthShell } from '../../oauth/shell';

export const metadata: Metadata = { title: { absolute: `Give a picture — ${brand.name}` }, robots: { index: false, follow: false }, icons: studioIcons };
export const dynamic = 'force-dynamic';
export const generateViewport = studioViewport;

const FAILED: Record<string, string> = {
  image_not_allowed: 'That isn’t a PNG, JPEG or WebP picture of 5 MB or less. Choose another.',
  missing: 'Choose a picture first.',
};

// An AI app's upload link (docs/mcp-connector.md, Getting the picture to the server): the link
// is the permission, for one picture, for what the app asked
export default async function UploadPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { token } = await params;
  const q = await searchParams;
  if (!transportAllowed(await origin()) || !(await mcpEnabled())) {
    return <OAuthShell><Notice title="AI connections are off">This link can’t be used while they are off.</Notice></OAuthShell>;
  }
  const link = /^[\w-]{20,80}$/.test(token) ? await linkFor(token) : null;
  if (!link) return <OAuthShell><Notice title="This link doesn’t work">Ask the app for a new one.</Notice></OAuthShell>;
  if (link.state === 'used') return <OAuthShell><Notice title={q.done ? 'Picture received' : 'This link has been used'}>{q.done ? `You can close this page and tell ${link.app} it’s there.` : 'It takes one picture. Ask the app for a new link to give another.'}</Notice></OAuthShell>;
  if (link.state === 'expired') return <OAuthShell><Notice title="This link has expired">Links last 15 minutes. Ask the app for a new one.</Notice></OAuthShell>;
  const forWhat = link.purpose === 'cover' ? `the cover of “${link.item ?? 'an item'}”` : 'a picture on your home page';
  return (
    <OAuthShell>
      <h1 className="gs-oauth-title">Give {link.app} a picture</h1>
      <p className="gs-oauth-hint">
        {link.app} asked for {forWhat}. Choose one PNG, JPEG or WebP picture, 5 MB at most.
        {link.purpose === 'cover' ? ' Covers are portrait, 2:3; 1200 × 1800 pixels or more looks best.' : ''}
      </p>
      {q.failed && FAILED[q.failed] ? <p className="gs-oauth-hint gs-oauth-failed" role="alert">{FAILED[q.failed]}</p> : null}
      <form className="gs-oauth-enter" method="post" action={`/api/mcp/upload/${token}`} encType="multipart/form-data">
        <input className="gs-oauth-file" type="file" name="picture" accept="image/png,image/jpeg,image/webp" required aria-label="Picture" />
        <div className="gs-oauth-actions"><button type="submit">Send picture</button></div>
      </form>
    </OAuthShell>
  );
}
