import { isIP } from 'node:net';

export type CollectedEvent =
  | { kind: 'pageview'; path: string; referrer?: string }
  | { kind: 'link'; path: string; target: string };

export function clientAddress(forwardedFor: string | null): string | undefined {
  const ip = forwardedFor?.split(',')[0].trim();
  return ip && isIP(ip) ? ip : undefined;
}

// Keeps only the page path, the referring site's name and an outbound link's site name: never queries or fragments.
export function collectionPayload(body: unknown, host: string): CollectedEvent | null {
  if (!body || typeof body !== 'object' || !('type' in body) || !('url' in body)) return null;
  if (typeof body.url !== 'string' || body.url.length > 2000) return null;
  let base: URL;
  let url: URL;
  try {
    base = new URL(`https://${host}`);
    url = new URL(body.url, base);
  } catch { return null; }
  if (url.host !== base.host || !/^https?:$/.test(url.protocol) || /^\/(?:preview|studio|api)(?:\/|$)/i.test(url.pathname)) return null;
  const path = url.pathname.slice(0, 500);
  if (body.type === 'link') {
    if (!('target' in body) || typeof body.target !== 'string' || !/^[a-z0-9.-]{1,253}$/i.test(body.target)) return null;
    const target = body.target.toLowerCase();
    return target === base.hostname ? null : { kind: 'link', path, target };
  }
  if (body.type !== 'pageview') return null;
  const event: CollectedEvent = { kind: 'pageview', path };
  if ('referrer' in body && typeof body.referrer === 'string' && body.referrer && body.referrer.length <= 2000) {
    try {
      const referrer = new URL(body.referrer, base);
      if (/^https?:$/.test(referrer.protocol) && referrer.host !== base.host) event.referrer = referrer.hostname.replace(/^www\./, '');
    } catch { /* Invalid referrers are not collected. */ }
  }
  return event;
}
