import { readFileSync } from 'node:fs';
import path from 'node:path';
import { runInNewContext } from 'node:vm';
import { createCanvas, GlobalFonts, type Canvas, type SKRSContext2D } from '@napi-rs/canvas';

// The built-in cover, drawn on the server from the studio's own file (src/studio/goldfish-covers.js),
// so an app's publish preview and publish get the cover the studio would send
// (docs/mcp-connector.md, Drawing the built-in cover on the server).

const ROOT = process.cwd();
const COVERS_JS = path.join(ROOT, 'src/studio/goldfish-covers.js');
const NEO_CSS = path.join(ROOT, 'vendor/neo/styles.css');

interface Face { alias: string; weight: number; italic: boolean; ranged: boolean }
interface Covers { renderFull(meta: Record<string, unknown>, opts?: object): Canvas; TEMPLATES: { titleFamily: string; subtitleFamily: string; authorFamily: string }[] }

let loaded: { covers: Covers; faces: Map<string, Face[]> } | null = null;

// This canvas matches a family to the last file registered for it, whatever weight or style is
// asked for: so each face is registered under a name of its own, and each font the cover asks
// for is pointed at the nearest face of its family (then its other-script files, as a browser would)
function registerFaces(families: Set<string>): Map<string, Face[]> {
  const css = readFileSync(NEO_CSS, 'utf8');
  const faces = new Map<string, Face[]>();
  for (const rule of css.match(/@font-face\s*\{[^}]*\}/g) ?? []) {
    const family = /font-family:\s*['"]([^'"]+)['"]/.exec(rule)?.[1];
    const file = /src:\s*url\(['"]?([^'")]+)['"]?\)/.exec(rule)?.[1];
    if (!family || !file || !families.has(family)) continue;
    const weight = Number(/font-weight:\s*(\d+)/.exec(rule)?.[1] ?? 400);
    const italic = /font-style:\s*italic/.test(rule);
    const ranged = /unicode-range:/.test(rule);
    const list = faces.get(family) ?? [];
    const alias = `${family}|${weight}|${italic ? 'italic' : 'normal'}|${list.length}`;
    GlobalFonts.registerFromPath(path.join(path.dirname(NEO_CSS), file), alias);
    list.push({ alias, weight, italic, ranged });
    faces.set(family, list);
  }
  return faces;
}

function load() {
  if (loaded) return loaded;
  const src = readFileSync(COVERS_JS, 'utf8') + '\n;globalThis.NeoCovers = NeoCovers;';
  const sandbox: Record<string, unknown> = {
    document: { createElement: (tag: string) => (tag === 'canvas' ? fitted(createCanvas(300, 150)) : null) },
    Math, Number, String, Array, Object, JSON, Map, Set, Promise, Error,
  };
  runInNewContext(src, sandbox, { filename: 'goldfish-covers.js' });
  const covers = sandbox.NeoCovers as Covers;
  const families = new Set(covers.TEMPLATES.flatMap((t) => [t.titleFamily, t.subtitleFamily, t.authorFamily]));
  loaded = { covers, faces: registerFaces(families) };
  return loaded;
}

function nearest(faces: Face[], weight: number, italic: boolean): string[] {
  const rank = (f: Face) => (f.italic === italic ? 0 : 10000) + Math.abs(f.weight - weight);
  const best = (list: Face[]) => [...list].sort((a, b) => rank(a) - rank(b));
  const main = best(faces.filter((f) => !f.ranged));
  const pick = main[0];
  // the other-script files of the chosen weight and style follow it
  const ranged = best(faces.filter((f) => f.ranged && (!pick || (f.weight === pick.weight && f.italic === pick.italic))));
  return [...(pick ? [pick.alias] : []), ...ranged.map((f) => f.alias)];
}

function mapFont(value: string): string {
  const m = /^\s*(italic\s+)?(\d{3})\s+([\d.]+px)\s+"([^"]+)"(.*)$/.exec(value);
  if (!m || !loaded) return value;
  const faces = loaded.faces.get(m[4]);
  if (!faces?.length) return value;
  const names = nearest(faces, Number(m[2]), !!m[1]).map((a) => `"${a}"`).join(', ');
  return `${m[1] ?? ''}${m[2]} ${m[3]} ${names}${m[5]}`;
}

function fitted(canvas: Canvas): Canvas {
  const getContext = canvas.getContext.bind(canvas);
  (canvas as unknown as { getContext: (k: string) => SKRSContext2D }).getContext = (kind: string) => {
    const ctx = getContext(kind as '2d');
    let proto: object | null = Object.getPrototypeOf(ctx);
    let desc: PropertyDescriptor | undefined;
    while (proto && !(desc = Object.getOwnPropertyDescriptor(proto, 'font'))) proto = Object.getPrototypeOf(proto);
    if (desc && !Object.prototype.hasOwnProperty.call(ctx, 'font')) {
      Object.defineProperty(ctx, 'font', {
        configurable: true,
        get: () => desc!.get!.call(ctx),
        set: (v: string) => desc!.set!.call(ctx, mapFont(v)),
      });
    }
    return ctx;
  };
  return canvas;
}

// The cover as the studio sends it on publish: 800 pixels wide, JPEG at 0.85 (editor-host.js, covers.picture)
export async function drawnCover(meta: Record<string, unknown>): Promise<Uint8Array> {
  const { covers } = load();
  const full = covers.renderFull(meta, {});
  const small = createCanvas(800, Math.round((800 * full.height) / full.width));
  small.getContext('2d').drawImage(full, 0, 0, small.width, small.height);
  return new Uint8Array(await small.encode('jpeg', 85));
}
