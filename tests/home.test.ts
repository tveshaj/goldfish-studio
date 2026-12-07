import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import postgres from 'postgres';
import { createHome } from '@/server/home/store';
import { cleanSections, DEFAULT_HOME, mediaOf, paragraphs, problemsOf, safeLink, SECTION_TYPES, SectionError } from '@/server/home/sections';
import { isFont, isTheme, NEO_FONTS, SITE_FONT_FOR, SITE_FONTS, siteFont, THEMES } from '@/themes';

describe('the home page\u2019s sections', () => {
  it('keeps each kind\u2019s own fields, cleaned, and leaves out what it does not know', () => {
    const [hero, articles, quotes, about, featured] = cleanSections([
      { id: 'top', type: 'hero', data: { heading: 'Amrita\nPanda', line: 'x'.repeat(500), buttonLabel: 'Read', buttonLink: '/articles/a', html: '<script>' } },
      { id: 'top', type: 'articles', data: { count: 99 } },
      { type: 'testimonials', data: { items: [{ quote: 'Lovely.\r\n\r\nTruly.', name: 'A Reader', extra: 1 }, 'junk'] } },
      { type: 'about', data: { image: '../../etc/passwd', text: 7 } },
      { type: 'featured', data: { item: 'book-the-salt-road-abc' } },
      { type: 'marquee', data: {} },
      'junk',
    ]);
    expect(hero).toEqual({ id: 'top', type: 'hero', data: { heading: 'Amrita Panda', line: 'x'.repeat(200), buttonLabel: 'Read', buttonLink: '/articles/a', latest: false } });
    // a second section asking for the same id gets one of its own
    expect(articles.id).not.toBe('top');
    expect(articles.data).toEqual({ heading: '', title: '', count: 20, category: '' });
    expect(quotes.data.items).toEqual([{ quote: 'Lovely.\n\nTruly.', name: 'A Reader', source: '' }, { quote: '', name: '', source: '' }]);
    expect(about.data).toEqual({ heading: '', title: '', text: '', image: '', buttonLabel: '', buttonLink: '', note: '' });
    expect(featured.data).toEqual({ item: 'book-the-salt-road-abc', eyebrow: '', buttonLabel: '', buttonLink: '' });
    expect(() => cleanSections('nope')).toThrow(SectionError);
    expect(() => cleanSections(Array(21).fill({ type: 'quote' }))).toThrow('20 sections');
  });

  it('lets only real addresses be followed, and says which ones are not', () => {
    expect(safeLink('/articles/on-leaving')).toBe('/articles/on-leaving');
    expect(safeLink(' https://example.com/a?b=1 ')).toBe('https://example.com/a?b=1');
    expect(safeLink('mailto:amrita@example.com')).toBe('mailto:amrita@example.com');
    for (const bad of ['javascript:alert(1)', '//evil.example', '/a b', 'articles/x', 'mailto:nobody', 'mailto:a@b.c/../x', '', 7]) expect(safeLink(bad)).toBeNull();
    const sections = cleanSections([
      { type: 'cta', data: { heading: 'Come in', buttonLabel: 'Go', buttonLink: 'javascript:alert(1)' } },
      { type: 'hero', data: { buttonLabel: 'Read' } },
      { type: 'hero', data: { buttonLink: '/books/x' } },
    ]);
    expect(problemsOf(sections)).toEqual([
      'Call to action: \u201cjavascript:alert(1)\u201d is not an address. Use a path on this site (/articles/\u2026), a full address (https://\u2026) or an email (mailto:\u2026).',
      'Hero: the button \u201cRead\u201d needs somewhere to go.',
    ]);
  });

  it('starts as the page the site always had, and every kind has defaults for all its fields', () => {
    expect(DEFAULT_HOME.map((s) => s.type)).toEqual(['hero', 'articles', 'books']);
    for (const t of SECTION_TYPES) expect(Object.keys(t.defaults).sort()).toEqual(t.fields.map((f) => f.key).sort());
    expect(paragraphs('One.\n\n\n  Two\nstill two.\n\n')).toEqual(['One.', 'Two\nstill two.']);
    expect(mediaOf(cleanSections([{ type: 'about', data: { image: 'a'.repeat(32) } }, { type: 'about', data: {} }]))).toEqual(['a'.repeat(32)]);
    expect(THEMES.map((t) => t.id)).toEqual(['paper', 'ink']);
    expect(isTheme('ink')).toBe(true);
    expect(isTheme('../ink')).toBe(false);
  });

  it('keeps a FAQ\u2019s questions and a story\u2019s text, and a hero\u2019s switch as a switch', () => {
    const [faq, story, hero] = cleanSections([
      { type: 'faq', data: { title: 'Questions, answered plainly', items: [{ question: 'Is this the whole book?\n', answer: 'No.\r\n\r\nChapter one only.' }] } },
      { type: 'story', data: { text: 'One.\n\nTwo.' } },
      { type: 'hero', data: { latest: 'yes' } },
    ]);
    expect(faq.data).toEqual({ heading: '', title: 'Questions, answered plainly', items: [{ question: 'Is this the whole book? ', answer: 'No.\n\nChapter one only.' }] });
    expect(story.data).toEqual({ heading: '', title: '', text: 'One.\n\nTwo.' });
    expect(hero.data.latest).toBe(false);
    expect(cleanSections([{ type: 'hero', data: { latest: true } }])[0].data.latest).toBe(true);
  });

  it('has a font of its own for each one NEO offers, and nothing that depends on the reader’s device', () => {
    const menu = readFileSync('vendor/neo/app/menu.js', 'utf8');
    const neo = Object.fromEntries([...menu.matchAll(/^ {2}'([^']+)': '([^']+)',?$/gm)].map((m) => [m[1], m[2]]));
    expect(NEO_FONTS).toEqual(neo);
    expect(Object.keys(NEO_FONTS).every((n) => siteFont(n))).toBe(true);
    expect(Object.values(SITE_FONT_FOR).every(isFont)).toBe(true);
    for (const [name, stack] of Object.entries(SITE_FONTS)) {
      // the font itself, then only a generic family while it loads
      expect(stack, name).toMatch(new RegExp(`^("${name}"|${name}), (serif|sans-serif)$`));
    }
    expect(THEMES.every((t) => t.headingFont === 'text' || isFont(t.headingFont))).toBe(true);
    expect([isFont('Gelasio'), isFont('Georgia'), siteFont('Palatino'), siteFont('Loggia'), siteFont('Comic Sans')]).toEqual([true, false, 'Loggia', 'Loggia', null]);
  });
});

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('the home page, kept (postgres)', () => {
  const sql = postgres(url ?? 'postgres://unused', { max: 2, onnotice: () => {} });
  const home = createHome(sql);
  const quote = { id: 'q', type: 'quote', data: { text: 'Something true.', attribution: 'Ma' } };

  beforeEach(async () => {
    await sql`truncate site_media`;
    await sql`delete from site_settings where key in ('home_draft', 'home_published', 'theme')`;
  });

  it('keeps a draft apart from what readers see until it is published, or put back', async () => {
    expect(await home.published()).toEqual({ sections: DEFAULT_HOME, custom: false });
    expect(await home.state()).toMatchObject({ sections: DEFAULT_HOME, changed: false, problems: [] });

    const drafted = await home.save([...DEFAULT_HOME, quote]);
    expect(drafted).toMatchObject({ changed: true, problems: [] });
    expect(drafted.sections.at(-1)).toEqual(quote);
    expect((await home.published()).custom).toBe(false);

    expect(await home.publish()).toMatchObject({ changed: false });
    expect((await home.published()).sections.at(-1)).toEqual(quote);

    await home.save([quote]);
    expect((await home.discard()).sections.map((s) => s.id)).toEqual(['hero', 'writing', 'books', 'q']);

    await home.save([{ type: 'cta', data: { buttonLabel: 'Go', buttonLink: 'nowhere' } }]);
    await expect(home.publish()).rejects.toThrow('is not an address');
    expect((await home.published()).sections).toHaveLength(4);
  });

  it('reads a page kept in the shapes it had before: a bare list, or with settings of its own', async () => {
    await sql`insert into site_settings (key, value) values ('home_published', ${JSON.stringify([quote])})`;
    expect(await home.published()).toEqual({ sections: [quote], custom: true });
    expect((await home.state()).changed).toBe(false);
    await sql`update site_settings set value = ${JSON.stringify({ sections: [quote], page: { heading: 'Old', noindex: true } })} where key = 'home_published'`;
    expect(await home.published()).toEqual({ sections: [quote], custom: true });
  });

  it('keeps the pictures a page uses, and lets go of the rest after an hour', async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1]);
    const used = await home.addMedia(png, 'image/png');
    const spare = await home.addMedia(png, 'image/png');
    const fresh = await home.addMedia(png, 'image/png');
    expect(await home.media(used)).toEqual({ bytes: Buffer.from(png), type: 'image/png' });
    expect(await home.media('../x')).toBeNull();
    await sql`update site_media set created_at = now() - interval '2 hours' where id in (${used}, ${spare})`;
    await home.save([{ type: 'about', data: { text: 'Hello.', image: used } }]);
    await home.publish();
    expect(await home.media(used)).not.toBeNull();
    expect(await home.media(spare)).toBeNull();
    expect(await home.media(fresh)).not.toBeNull();
    // the site's picture and icon are kept too
    const site = await home.addMedia(png, 'image/png');
    await sql`update site_media set created_at = now() - interval '2 hours'`;
    await sql`insert into site_settings (key, value) values ('site_image', ${site}) on conflict (key) do update set value = excluded.value`;
    await home.save([quote]);
    await home.publish();
    expect(await home.media(site)).not.toBeNull();
    expect(await home.media(used)).toBeNull();
    expect(await home.media(fresh)).toBeNull();
    await sql`delete from site_settings where key = 'site_image'`;
  });

  it('wears the theme it is given, and only a theme there is', async () => {
    expect(await home.theme()).toBe('paper');
    expect(await home.setTheme('ink')).toBe('ink');
    expect(await home.theme()).toBe('ink');
    await expect(home.setTheme('bricks')).rejects.toBeInstanceOf(SectionError);
    await sql`update site_settings set value = 'gone' where key = 'theme'`;
    expect(await home.theme()).toBe('paper');
  });

  it('keeps the two fonts chosen, and knows the one the writer writes in', async () => {
    await sql`delete from site_settings where key in ('font_text', 'font_heading')`;
    await sql`truncate library_files`;
    expect(await home.fonts()).toEqual({ text: null, heading: null, writing: null, writingIn: null });
    await sql`insert into library_files (path, content, size, mtime) values ('library.json', ${JSON.stringify({ fonts: { body: 'Baskerville' } })}, 1, 1)`;
    expect(await home.fonts()).toMatchObject({ writing: 'Libre Baskerville', writingIn: 'Baskerville' });
    expect(await home.setFonts({ text: 'Jost', heading: 'Loggia' })).toEqual({ text: 'Jost', heading: 'Loggia', writing: 'Libre Baskerville', writingIn: 'Baskerville' });
    expect(await home.setFonts({ text: null })).toMatchObject({ text: null, heading: 'Loggia' });
    await expect(home.setFonts({ heading: 'Comic Sans' })).rejects.toBeInstanceOf(SectionError);
    // only the site's own: one of NEO's names is not taken, but one kept from before is read as its match
    await expect(home.setFonts({ heading: 'Palatino' })).rejects.toBeInstanceOf(SectionError);
    await sql`update site_settings set value = 'Cambria' where key = 'font_heading'`;
    expect((await home.fonts()).heading).toBe('Caladea');
    await sql`truncate library_files`;
    await sql`delete from site_settings where key in ('font_text', 'font_heading')`;
  });
});
