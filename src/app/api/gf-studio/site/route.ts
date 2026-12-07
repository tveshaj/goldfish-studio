import { NextResponse } from 'next/server';
import { cleanProfiles, PLATFORMS } from '@/server/profiles';
import { MEDIA_ID } from '@/server/seo';
import { writeSettings } from '@/server/settings';
import { siteInfo } from '@/server/site';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// the site's settings, and the platforms a profile may be on (for the studio's list)
export async function GET() {
  return NextResponse.json({ result: { ...(await siteInfo()), platforms: PLATFORMS.map(([id, name, hosts]) => ({ id, name, hosts })) } });
}

const line = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : null);
const media = (v: unknown) => (typeof v === 'string' && (v === '' || MEDIA_ID.test(v)) ? v : null);

// the fields of Site → General, saved together; one left out stays as it is.
// A refusal names the field it is about (and, for a profile, which one), for the form to point at.
export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Bad request' }, { status: 400 });
  const bad = (error: string, field?: string, index?: number) => NextResponse.json({ error, field, index }, { status: 400 });
  const out: Record<string, string> = {};
  const texts: [string, string, number][] = [
    ['title', 'site_title', 120], ['description', 'site_description', 300],
    ['imageAlt', 'site_image_alt', 200],
  ];
  for (const [key, setting, max] of texts) {
    if (body[key] === undefined) continue;
    const v = line(body[key], max);
    if (v === null) return bad('Bad request', key);
    out[setting] = v;
  }
  if (out.site_title === '') return bad('The site needs a name.', 'title');
  if (body.email !== undefined) {
    const v = line(body.email, 254);
    if (v === null) return bad('Bad request', 'email');
    if (v && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return bad('Enter a valid email address.', 'email');
    out.contact_email = v;
  }
  if (body.phone !== undefined) {
    const v = line(body.phone, 32);
    if (v === null) return bad('Bad request', 'phone');
    const digits = v.replace(/\D/g, '').length;
    if (v && (!/^\+?[\d\s\-().]+$/.test(v) || digits < 7 || digits > 15)) {
      return bad('Enter a valid phone number, including country code.', 'phone');
    }
    out.contact_phone = v;
  }
  for (const [key, setting] of [['image', 'site_image'], ['icon', 'site_icon']]) {
    if (body[key] === undefined) continue;
    const v = media(body[key]);
    if (v === null) return bad('That picture is not one of the site’s.', key);
    out[setting] = v;
  }
  if (body.profiles !== undefined) {
    const done = cleanProfiles(body.profiles);
    if ('error' in done) return bad(done.error, 'profiles', done.index);
    out.author_profiles = JSON.stringify(done.profiles);
  }
  for (const [key, setting] of [['blockAi', 'block_ai'], ['noindex', 'site_noindex']]) {
    if (body[key] === undefined) continue;
    if (typeof body[key] !== 'boolean') return bad('Bad request', key);
    out[setting] = body[key] ? '1' : '0';
  }
  await writeSettings(out);
  return NextResponse.json({ result: await siteInfo() });
}
