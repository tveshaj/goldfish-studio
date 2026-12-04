import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Everything NEO's window may ask of window.neo is listed in its preload.js.
// A NEO update that adds to that list fails here until the web bridge answers it.
const preload = readFileSync('vendor/neo/preload.js', 'utf8');
const bridge = readFileSync('public-src/studio/web-bridge.js', 'utf8');
const rpcRoute = readFileSync('src/app/api/gf-studio/library/rpc/route.ts', 'utf8');

const keysOf = (source: string, open: string) => {
  const body = source.slice(source.indexOf(open) + open.length);
  return [...body.matchAll(/^ {2,4}(\w+)(?=: |\(|,$)/gm)].map((m) => m[1]);
};

describe('the web bridge', () => {
  const wanted = keysOf(preload, "exposeInMainWorld('neo', {");
  const have = new Set(keysOf(bridge, 'window.neo = {'));

  it('reads preload.js as a list of names', () => {
    expect(wanted.length).toBeGreaterThan(60);
    expect(wanted).toContain('writeChapter');
    expect(wanted).toContain('onMenu');
  });

  it('answers every name preload.js exposes', () => {
    expect(wanted.filter((k) => !have.has(k))).toEqual([]);
  });

  it('sends the server only methods the server knows', () => {
    const served = new Set([...rpcRoute.matchAll(/^ {2}(\w+): /gm)].map((m) => m[1]));
    const sent = new Set([
      ...[...bridge.matchAll(/rpc\('(\w+)'/g)].map((m) => m[1]),
      ...[...bridge.matchAll(/S\.read\('(\w+)'/g)].map((m) => m[1]),
      ...[...bridge.matchAll(/S\.write\(\{\s*method: '(\w+)'/g)].map((m) => m[1]),
    ]);
    expect(sent.size).toBeGreaterThan(15);
    expect([...sent].filter((m) => !served.has(m))).toEqual([]);
  });
});
