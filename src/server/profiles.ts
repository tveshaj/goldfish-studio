// The writer's pages elsewhere (Site → General → About you): a platform and a link each.
// Linked at the foot of every page, and told to search engines as the writer's own (sameAs).

export interface Profile { platform: string; label: string; url: string }

export const MAX_PROFILES = 10;

// id, name, the hosts it lives at (a subdomain counts)
export const PLATFORMS: [string, string, string[]][] = [
  ['instagram', 'Instagram', ['instagram.com']],
  ['goodreads', 'Goodreads', ['goodreads.com']],
  ['substack', 'Substack', ['substack.com']],
  ['linkedin', 'LinkedIn', ['linkedin.com']],
  ['amazon', 'Amazon', ['amazon.com', 'amazon.in', 'amazon.co.uk']],
  ['x', 'X', ['x.com', 'twitter.com']],
  ['facebook', 'Facebook', ['facebook.com']],
  ['medium', 'Medium', ['medium.com']],
  ['threads', 'Threads', ['threads.net']],
  ['bluesky', 'Bluesky', ['bsky.app']],
  ['youtube', 'YouTube', ['youtube.com']],
  ['github', 'GitHub', ['github.com']],
  ['website', 'Website', []],
  ['other', 'Other', []],
];
const BY_ID = new Map(PLATFORMS.map(([id, name]) => [id, name]));

/** the platform an address is on, or 'website' */
export function platformOf(url: string): string {
  let host = '';
  try { host = new URL(url).hostname.replace(/^www\./, ''); } catch { return 'website'; }
  return PLATFORMS.find(([, , hosts]) => hosts.some((h) => host === h || host.endsWith('.' + h)))?.[0] ?? 'website';
}

/** what a profile is called on the page */
export const profileName = (p: Profile) => (p.platform === 'other' && p.label ? p.label : BY_ID.get(p.platform) ?? 'Website');

function httpsUrl(v: unknown): string | null {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!/^https:\/\//i.test(s) || s.length > 500) return null;
  try { return new URL(s).href; } catch { return null; }
}

// as given by the studio: rows of { platform, label, url } (or, as kept before, bare addresses); empty rows left out
export function cleanProfiles(raw: unknown): { profiles: Profile[] } | { error: string; index: number } {
  const rows = (Array.isArray(raw) ? raw : []).map((r) => (typeof r === 'string' ? { url: r } : r && typeof r === 'object' ? (r as Record<string, unknown>) : {}));
  const profiles: Profile[] = [];
  for (const [index, r] of rows.entries()) {
    const given = typeof r.url === 'string' ? r.url.trim() : '';
    if (!given) continue;
    const url = httpsUrl(given);
    if (!url) return { error: `“${given}” is not a full address. A profile starts with https://`, index };
    const platform = typeof r.platform === 'string' && BY_ID.has(r.platform) ? r.platform : platformOf(url);
    const label = platform === 'other' && typeof r.label === 'string' ? r.label.replace(/\s+/g, ' ').trim().slice(0, 40) : '';
    if (platform === 'other' && !label) return { error: 'Name the site this profile is on.', index };
    profiles.push({ platform, label, url });
  }
  if (profiles.length > MAX_PROFILES) return { error: `${MAX_PROFILES} profiles at most`, index: MAX_PROFILES };
  return { profiles };
}

// as kept: a JSON list of rows, or of bare addresses (before profiles had platforms)
export function readProfiles(json: string | undefined): Profile[] {
  let v: unknown;
  try { v = JSON.parse(json ?? '[]'); } catch { return []; }
  const done = cleanProfiles(v);
  return 'profiles' in done ? done.profiles : [];
}
