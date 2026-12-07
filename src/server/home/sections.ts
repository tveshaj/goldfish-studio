// The home page is a list of sections. Each kind says what the writer fills in;
// the theme says how it looks. What is kept is plain text: nothing here is markup.

export class SectionError extends Error {}

type Plain = { key: string; label: string; kind: 'text' | 'lines' | 'link'; max: number; hint?: string; placeholder?: string };
export type Field =
  | Plain
  | { key: string; label: string; kind: 'number'; min: number; max: number; hint?: string }
  | { key: string; label: string; kind: 'image' | 'item' | 'toggle' | 'category'; hint?: string }
  | { key: string; label: string; kind: 'entries'; max: number; noun: string; fields: Plain[] };

export interface SectionType {
  type: string;
  name: string;
  description: string;
  fields: Field[];
  defaults: Record<string, unknown>;
}

export interface Section {
  id: string;
  type: string;
  data: Record<string, unknown>;
}

const heading = (fallback: string): Plain => ({ key: 'heading', label: 'Heading', kind: 'text', max: 120, placeholder: fallback, hint: `The small line above. Left blank: “${fallback}”.` });
const title = (example: string): Plain => ({ key: 'title', label: 'Title', kind: 'text', max: 160, placeholder: example, hint: 'A larger line under the heading. Left blank, there is none.' });
const LINK_PLACEHOLDER = '/articles/…, https://… or mailto:…';
const button: Plain[] = [
  { key: 'buttonLabel', label: 'Button', kind: 'text', max: 60, placeholder: 'Read the latest', hint: 'Left blank, there is no button.' },
  { key: 'buttonLink', label: 'Button goes to', kind: 'link', max: 500, placeholder: LINK_PLACEHOLDER },
];

export const SECTION_TYPES: SectionType[] = [
  {
    type: 'hero', name: 'Hero', description: 'The opening: a heading, a line under it, and a button if you want one.',
    fields: [
      { key: 'heading', label: 'Heading', kind: 'text', max: 120, placeholder: 'Stories from the coast of Odisha', hint: 'Left blank, there is none.' },
      { key: 'line', label: 'Line under it', kind: 'text', max: 200, hint: 'Left blank, there is none.' },
      ...button,
      { key: 'latest', label: 'Show the newest article under it', kind: 'toggle', hint: '“Read the latest”, with its title, as it changes.' },
    ],
    defaults: { heading: '', line: '', buttonLabel: '', buttonLink: '', latest: false },
  },
  {
    type: 'story', name: 'Story', description: 'A longer passage: what a book is about, or what the site is for.',
    fields: [heading('The story'), title('Sixty-two years under. Seven days above.'), { key: 'text', label: 'Text', kind: 'lines', max: 6000, hint: 'A blank line starts a new paragraph.' }],
    defaults: { heading: '', title: '', text: '' },
  },
  {
    type: 'articles', name: 'Latest writing', description: 'Your newest articles, newest first. It fills itself as you publish.',
    fields: [
      heading('Writing'), title('Notes from the coast'), { key: 'count', label: 'How many', kind: 'number', min: 3, max: 20 },
      { key: 'category', label: 'Only from', kind: 'category', hint: 'One category, with the ones under it. Left as it is: every article.' },
    ],
    defaults: { heading: '', title: '', count: 6, category: '' },
  },
  {
    type: 'books', name: 'Books', description: 'Every book on the site, with its cover. It fills itself as you publish.',
    fields: [heading('Books'), title('Novels, a chapter at a time')],
    defaults: { heading: '', title: '' },
  },
  {
    type: 'about', name: 'About', description: 'A few paragraphs about you or the work, with a picture and a button if you like.',
    fields: [
      heading('About'), title('Amrita Panda'),
      { key: 'text', label: 'Text', kind: 'lines', max: 3000, hint: 'A blank line starts a new paragraph.' },
      { key: 'image', label: 'Picture', kind: 'image', hint: 'PNG, JPEG or WebP, 5 MB at most.' },
      { ...button[0], placeholder: 'Write to me' }, button[1],
      { key: 'note', label: 'Small note under the button', kind: 'text', max: 200, placeholder: 'Readers and book clubs welcome.' },
    ],
    defaults: { heading: '', title: '', text: '', image: '', buttonLabel: '', buttonLink: '', note: '' },
  },
  {
    type: 'testimonials', name: 'Testimonials', description: 'What readers and reviewers have said. Past three, they turn like pages.',
    fields: [heading('Praise'), title('What early readers are saying'), {
      key: 'items', label: 'Entries', kind: 'entries', max: 12, noun: 'entry',
      fields: [
        { key: 'quote', label: 'What they said', kind: 'lines', max: 600 },
        { key: 'name', label: 'Who', kind: 'text', max: 120 },
        { key: 'source', label: 'Where', kind: 'text', max: 120, placeholder: 'A newspaper, a book, a letter' },
      ],
    }],
    defaults: { heading: '', title: '', items: [] },
  },
  {
    type: 'featured', name: 'Featured', description: 'One book or article, shown large, with its cover, its blurb and a way in.',
    fields: [
      { key: 'item', label: 'Book or article', kind: 'item', hint: 'Only what is on the site can be featured. A book’s button opens its first chapter.' },
      { key: 'eyebrow', label: 'Heading', kind: 'text', max: 60, placeholder: 'A debut novel', hint: 'The small line above its title. Left blank: “Book” or “Writing”.' },
      { key: 'buttonLabel', label: 'Second button', kind: 'text', max: 60, placeholder: 'Buy the paperback', hint: 'Left blank, there is only the one.' },
      { key: 'buttonLink', label: 'Second button goes to', kind: 'link', max: 500, placeholder: LINK_PLACEHOLDER },
    ],
    defaults: { item: '', eyebrow: '', buttonLabel: '', buttonLink: '' },
  },
  {
    type: 'quote', name: 'Quote', description: 'One passage, set large: yours, or someone else’s.',
    fields: [{ key: 'text', label: 'Quote', kind: 'lines', max: 600 }, { key: 'attribution', label: 'Said by', kind: 'text', max: 160 }],
    defaults: { text: '', attribution: '' },
  },
  {
    type: 'faq', name: 'FAQ', description: 'Questions readers ask, each opening to its answer.',
    fields: [heading('Before you ask'), title('Questions, answered plainly'), {
      key: 'items', label: 'Questions', kind: 'entries', max: 20, noun: 'question',
      fields: [
        { key: 'question', label: 'Question', kind: 'text', max: 200 },
        { key: 'answer', label: 'Answer', kind: 'lines', max: 1500, hint: 'A blank line starts a new paragraph.' },
      ],
    }],
    defaults: { heading: '', title: '', items: [] },
  },
  {
    type: 'cta', name: 'Call to action', description: 'A short invitation and a button: to a book, an article, or somewhere else.',
    fields: [{ key: 'heading', label: 'Heading', kind: 'text', max: 120 }, { key: 'text', label: 'Text', kind: 'lines', max: 600 }, ...button],
    defaults: { heading: '', text: '', buttonLabel: '', buttonLink: '' },
  },
];

const BY_TYPE = new Map(SECTION_TYPES.map((t) => [t.type, t]));
export const typeOf = (type: string) => BY_TYPE.get(type);
export const MAX_SECTIONS = 20;

// the page before the writer has made one: today's home, as it always was
export const DEFAULT_HOME: Section[] = [
  { id: 'hero', type: 'hero', data: { ...typeOf('hero')!.defaults } },
  { id: 'writing', type: 'articles', data: { ...typeOf('articles')!.defaults, count: 20 } },
  { id: 'books', type: 'books', data: { ...typeOf('books')!.defaults } },
];

const MEDIA_ID = /^[a-f0-9]{32}$/;
const ITEM_ID = /^[\w.-]{1,200}$/;
const SECTION_ID = /^[a-z0-9-]{1,40}$/;
const newId = () => 's-' + Math.random().toString(36).slice(2, 10);

function cleanValue(f: Field, v: unknown): unknown {
  switch (f.kind) {
    case 'text': case 'link': return typeof v === 'string' ? v.replace(/[\r\n\t]+/g, ' ').slice(0, f.max) : '';
    case 'lines': return typeof v === 'string' ? v.replace(/\r\n?/g, '\n').slice(0, f.max) : '';
    case 'number': {
      const n = Math.round(Number(v));
      return Number.isFinite(n) ? Math.min(f.max, Math.max(f.min, n)) : f.min;
    }
    case 'image': return typeof v === 'string' && MEDIA_ID.test(v) ? v : '';
    case 'item': return typeof v === 'string' && ITEM_ID.test(v) ? v : '';
    case 'toggle': return v === true;
    case 'category': return typeof v === 'string' && /^\d{1,9}$/.test(v) ? v : typeof v === 'number' && Number.isInteger(v) && v > 0 ? String(v) : '';
    case 'entries': {
      const list = Array.isArray(v) ? v.slice(0, f.max) : [];
      return list.map((e) => Object.fromEntries(f.fields.map((sub) => [sub.key, cleanValue(sub, e && typeof e === 'object' ? (e as Record<string, unknown>)[sub.key] : '')])));
    }
  }
}

// Whatever came in, as sections the site can keep: unknown kinds and fields left out
export function cleanSections(raw: unknown): Section[] {
  if (!Array.isArray(raw)) throw new SectionError('The page is a list of sections');
  if (raw.length > MAX_SECTIONS) throw new SectionError(`A page holds ${MAX_SECTIONS} sections at most`);
  const seen = new Set<string>();
  const out: Section[] = [];
  for (const s of raw) {
    if (!s || typeof s !== 'object') continue;
    const { id, type, data } = s as Record<string, unknown>;
    const def = typeof type === 'string' ? typeOf(type) : undefined;
    if (!def) continue;
    let key = typeof id === 'string' && SECTION_ID.test(id) ? id : newId();
    while (seen.has(key)) key = newId();
    seen.add(key);
    const given = data && typeof data === 'object' ? (data as Record<string, unknown>) : {};
    out.push({ id: key, type: def.type, data: Object.fromEntries(def.fields.map((f) => [f.key, cleanValue(f, given[f.key] ?? def.defaults[f.key])])) });
  }
  return out;
}

// a link readers may follow: a path on this site, a web address, or an email address
export function safeLink(v: unknown): string | null {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!s) return null;
  if (s.startsWith('/')) return s.startsWith('//') || /[\s\\]/.test(s) ? null : s;
  if (/^mailto:[^\s@/\\]+@[^\s@/\\]+\.[^\s@/\\]+$/i.test(s)) return s;
  if (!/^https?:\/\//i.test(s)) return null;
  try { new URL(s); return s; } catch { return null; }
}

// what stands between the draft and the site
export function problemsOf(sections: Section[]): string[] {
  const out: string[] = [];
  for (const s of sections) {
    const def = typeOf(s.type)!;
    for (const f of def.fields) {
      if (f.kind !== 'link') continue;
      const v = String(s.data[f.key] ?? '').trim();
      if (v && !safeLink(v)) out.push(`${def.name}: “${v}” is not an address. Use a path on this site (/articles/…), a full address (https://…) or an email (mailto:…).`);
    }
    const label = String(s.data.buttonLabel ?? '').trim();
    if (label && !String(s.data.buttonLink ?? '').trim()) out.push(`${def.name}: the button “${label}” needs somewhere to go.`);
  }
  return out;
}

export const paragraphs = (text: unknown) => String(text ?? '').split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);

export function mediaOf(sections: Section[]): string[] {
  return sections.flatMap((s) => typeOf(s.type)!.fields.filter((f) => f.kind === 'image').map((f) => String(s.data[f.key] ?? ''))).filter(Boolean);
}
