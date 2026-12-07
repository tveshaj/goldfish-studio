import { randomBytes } from 'node:crypto';
import type postgres from 'postgres';
import { DEFAULT_THEME, isFont, isTheme, siteFont } from '@/themes';
import { cleanSections, DEFAULT_HOME, mediaOf, problemsOf, SectionError, type Section } from './sections';

// The home page as the writer has it (a draft) and as readers have it (published).
// Both are kept in site_settings; pictures for it in site_media. What it says to search
// engines and shared links is the site's own (Site → General).

export interface HomeDoc { sections: Section[] }

export interface HomeState extends HomeDoc {
  /** the draft is not what readers see */
  changed: boolean;
  problems: string[];
}

// (kept as a bare list of sections at first, then for a while with settings of its own, now in General)
const parse = (s: string | undefined): HomeDoc | null => {
  if (!s) return null;
  try {
    const v = JSON.parse(s);
    return { sections: cleanSections(Array.isArray(v) ? v : v.sections) };
  } catch { return null; }
};
const same = (a: HomeDoc, b: HomeDoc) => JSON.stringify(a) === JSON.stringify(b);
const DEFAULT_DOC: HomeDoc = { sections: DEFAULT_HOME };

export function createHome(sql: postgres.Sql) {
  async function settings(keys: string[]): Promise<Record<string, string>> {
    const rows = await sql`select key, value from site_settings where key in ${sql(keys)}`;
    return Object.fromEntries(rows.map((r) => [r.key as string, r.value as string]));
  }
  const put = (key: string, value: string) => sql`
    insert into site_settings (key, value) values (${key}, ${value}) on conflict (key) do update set value = excluded.value`;

  /** what readers see; custom: the writer has published a page of their own */
  async function published(): Promise<HomeDoc & { custom: boolean }> {
    const s = parse((await settings(['home_published'])).home_published);
    return s ? { ...s, custom: true } : { ...DEFAULT_DOC, custom: false };
  }

  async function state(): Promise<HomeState> {
    const s = await settings(['home_draft', 'home_published']);
    const live = parse(s.home_published) ?? DEFAULT_DOC;
    const draft = parse(s.home_draft) ?? live;
    return { ...draft, changed: !same(draft, live), problems: problemsOf(draft.sections) };
  }

  async function save(raw: unknown): Promise<HomeState> {
    await put('home_draft', JSON.stringify({ sections: cleanSections(raw) }));
    return state();
  }

  async function publish(): Promise<HomeState> {
    const now = await state();
    if (now.problems.length) throw new SectionError(now.problems.join(' '));
    await sql.begin(async (tx) => {
      await tx`insert into site_settings (key, value) values ('home_published', ${JSON.stringify({ sections: now.sections })})
        on conflict (key) do update set value = excluded.value`;
      await tx`delete from site_settings where key = 'home_draft'`;
    });
    await purgeMedia();
    return state();
  }

  async function discard(): Promise<HomeState> {
    await sql`delete from site_settings where key = 'home_draft'`;
    await purgeMedia();
    return state();
  }

  // a picture is kept while anything uses it (and for an hour after it came, while it waits to be),
  // and for a day after an AI app took it off the page, so that page can be put back (src/server/mcp/tools/home.ts)
  async function purgeMedia(): Promise<void> {
    const s = await settings(['home_draft', 'home_published', 'site_image', 'site_icon']);
    const doc = (d: HomeDoc | null) => (d ? mediaOf(d.sections) : []);
    const keep = [...doc(parse(s.home_draft)), ...doc(parse(s.home_published)), s.site_image ?? '', s.site_icon ?? ''].filter(Boolean);
    await sql`delete from site_media where created_at < now() - interval '1 hour'
      and not (id = any(${keep}::text[]))
      and not exists (select 1 from publications p where p.share_image = site_media.id)
      and not exists (select 1 from mcp_kept_media k where k.media_id = site_media.id and k.until > now())`;
  }

  async function addMedia(bytes: Uint8Array, type: string): Promise<string> {
    const id = randomBytes(16).toString('hex');
    await sql`insert into site_media (id, bytes, type) values (${id}, ${Buffer.from(bytes)}, ${type})`;
    return id;
  }

  async function media(id: string): Promise<{ bytes: Uint8Array; type: string } | null> {
    if (!/^[a-f0-9]{32}$/.test(id)) return null;
    const [row] = await sql`select bytes, type from site_media where id = ${id}`;
    return row ? { bytes: row.bytes as Uint8Array, type: row.type as string } : null;
  }

  async function theme(): Promise<string> {
    const t = (await settings(['theme'])).theme;
    return isTheme(t) ? t : DEFAULT_THEME;
  }

  async function setTheme(id: unknown): Promise<string> {
    if (!isTheme(id)) throw new SectionError('There is no such theme');
    await put('theme', id);
    return id;
  }

  // the writer's choices (null: not chosen), and the site's font for the one they write in (NEO's Preferences)
  async function fonts(): Promise<{ text: string | null; heading: string | null; writing: string | null; writingIn: string | null }> {
    const s = await settings(['font_text', 'font_heading']);
    const [lib] = await sql`select content from library_files where path = 'library.json'`;
    let writingIn: unknown = null;
    try { writingIn = JSON.parse(lib?.content ?? '{}')?.fonts?.body; } catch { /* no library yet */ }
    const writing = siteFont(writingIn);
    return { text: siteFont(s.font_text), heading: siteFont(s.font_heading), writing, writingIn: writing ? (writingIn as string) : null };
  }

  async function setFonts(given: unknown) {
    const f = given && typeof given === 'object' ? (given as Record<string, unknown>) : {};
    for (const [key, v] of [['font_text', f.text], ['font_heading', f.heading]] as const) {
      if (v === undefined) continue;
      if (v === null || v === '') await sql`delete from site_settings where key = ${key}`;
      else if (isFont(v)) await put(key, v);
      else throw new SectionError('There is no such font');
    }
    return fonts();
  }

  return { published, state, save, publish, discard, purgeMedia, addMedia, media, theme, setTheme, fonts, setFonts };
}

export { SectionError };
