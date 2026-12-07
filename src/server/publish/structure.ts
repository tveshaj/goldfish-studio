// A book's entries as NEO names them (app/core.js: chapterKind, chapterName),
// in English: what a reader sees above each chapter.

type Json = Record<string, unknown>;

export interface Entry {
  id: string;
  kind: string;
  /** "Chapter 3", "Part II", "Prologue"; empty for an entry that goes by its title alone */
  label: string;
  title: string;
}

const KINDS = ['copyright', 'dedication', 'epigraph', 'contents', 'prologue', 'part', 'chapter', 'unnumbered', 'epilogue', 'acknowledgments', 'about'];
const STORY = ['chapter', 'unnumbered', 'prologue', 'epilogue'];
const NAMES: Record<string, string> = {
  copyright: 'Copyright', dedication: 'Dedication', epigraph: 'Epigraph', prologue: 'Prologue',
  epilogue: 'Epilogue', acknowledgments: 'Acknowledgments', about: 'About the Author',
};

const record = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {});

export function roman(n: number): string {
  const steps: [number, string][] = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
  let out = '';
  for (const [v, s] of steps) while (n >= v) { out += s; n -= v; }
  return out;
}

export const isArticle = (meta: Json) => record(meta.goldfish).type === 'article';

export function entriesOf(meta: Json): Entry[] {
  const order = Array.isArray(meta.chapterOrder) ? meta.chapterOrder.filter((c): c is string => typeof c === 'string') : [];
  const kinds = record(meta.chapterKinds);
  const titles = record(meta.chapterTitles);
  const kindOf = (id: string): string => {
    const k = kinds[id];
    if (typeof k === 'string' && KINDS.includes(k)) return k;
    // NEO 1.0 kept a prologue and an epilogue as roles of the first and last chapters
    if (order.length >= 2 && meta.prologue === id && order[0] === id) return 'prologue';
    if (order.length >= 2 && meta.epilogue === id && order[order.length - 1] === id) return 'epilogue';
    return 'chapter';
  };
  // a story of one chapter is just "the story": no number until a second joins it
  const story = order.filter((id) => STORY.includes(kindOf(id)) || kindOf(id) === 'part');
  const solo = story.length === 1 && kindOf(story[0]) === 'chapter';
  let chapter = 0;
  let part = 0;
  const out: Entry[] = [];
  for (const id of order) {
    const kind = kindOf(id);
    // (the contents page is drawn from the book's shape: the site has its own)
    if (kind === 'contents') continue;
    let label = NAMES[kind] ?? '';
    if (kind === 'chapter') label = solo ? '' : `Chapter ${++chapter}`;
    if (kind === 'part') {
      label = `Part ${roman(++part)}`;
      if (meta.restartNumbering) chapter = 0;
    }
    const title = STORY.includes(kind) && typeof titles[id] === 'string' ? (titles[id] as string).trim() : '';
    out.push({ id, kind, label, title });
  }
  return out;
}

export const heading = (e: { label: string; title: string }) => [e.label, e.title].filter(Boolean).join(' · ');

// Which cover the book wears, as NEO's coverMode picks it (app/shelf.js): the writer's
// own picture, or the one Goldfish draws from the seed, the title, the subtitle and the author
export function coverKey(meta: Json): string {
  const art = record(meta.coverArt);
  const painted = meta.coverMode === 'painted' && art.status === 'done' && !!art.file;
  if (meta.coverImage && meta.coverMode !== 'abstract' && !painted) return JSON.stringify(['image', meta.coverImage]);
  return JSON.stringify(['drawn', meta.coverSeed || meta.id, meta.title ?? '', meta.subtitle ?? '', meta.author ?? '']);
}
