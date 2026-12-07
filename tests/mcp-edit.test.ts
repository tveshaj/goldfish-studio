import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { mergeChapter, mergeParagraph } from '@/server/library/merge';
import { blocks, knownMarkup, MarkupError, toMarkdown, toParagraphs } from '@/server/mcp/markup';
import { textHash } from '@/server/mcp/snapshots';
import { applyEdits, replaceText } from '@/server/mcp/tools/edit';

const CH = '<p>The kettle sang.</p><p>She poured the tea <em>slowly</em>.</p><p>Rain at the window.</p>';
const ref = (html: string, n: number) => blocks(html)[n].ref;

describe('edits an app makes to a chapter', () => {
  it('adds, rewrites and removes paragraphs by ref, leaving the rest as they were', () => {
    const r = applyEdits(CH, [
      { op: 'insert', after: ref(CH, 0), content: 'Steam rose.', format: 'markdown' },
      { op: 'replace', ref: ref(CH, 2), content: 'Hail at the *window*.', format: 'markdown' },
    ]);
    expect(r.html).toBe('<p>The kettle sang.</p><p>Steam rose.</p><p>She poured the tea <em>slowly</em>.</p><p>Hail at the <em>window</em>.</p>');
    expect(applyEdits(CH, [{ op: 'delete', refs: [ref(CH, 1)] }]).html).toBe('<p>The kettle sang.</p><p>Rain at the window.</p>');
  });

  it('finds a paragraph that moved, and refuses one whose words changed', () => {
    const moved = '<p>New first line.</p>' + CH;
    expect(applyEdits(moved, [{ op: 'delete', refs: [ref(CH, 2)] }]).html).not.toContain('Rain at the window');
    const changed = CH.replace('Rain', 'Snow');
    expect(() => applyEdits(changed, [{ op: 'delete', refs: [ref(CH, 2)] }])).toThrow(expect.objectContaining({ code: 'paragraph_changed' }));
  });

  it('allows one edit per paragraph in a call', () => {
    expect(() => applyEdits(CH, [{ op: 'delete', refs: [ref(CH, 0)] }, { op: 'replace', ref: ref(CH, 0), content: 'x', format: 'markdown' }]))
      .toThrow(expect.objectContaining({ code: 'one_edit_per_paragraph' }));
  });

  it('changes words once, and only within one run of formatting', () => {
    expect(replaceText('<p>Tea &amp; toast.</p>', 'Tea & toast', 'Coffee & cake')).toBe('<p>Coffee &amp; cake.</p>');
    expect(() => replaceText('<p>la la</p>', 'la', 'x')).toThrow(expect.objectContaining({ code: 'find_not_unique' }));
    expect(() => replaceText('<p>gone</p>', 'here', 'x')).toThrow(expect.objectContaining({ code: 'find_not_found' }));
    expect(() => replaceText('<p>tea <em>slowly</em></p>', 'tea slowly', 'x')).toThrow(expect.objectContaining({ code: 'crosses_formatting' }));
  });
});

describe('what an app may write', () => {
  it('reads its own Markdown back to the same paragraph', () => {
    const p = '<p>A <strong>bold</strong> and <em>quiet</em> line,\u00a0with a <a href="https://example.com/">link</a>.</p>';
    expect(toParagraphs(toMarkdown(p), 'markdown', knownMarkup(p))).toEqual([p]);
  });

  it('refuses markup outside the allowlist rather than cleaning it', () => {
    expect(() => toParagraphs('<p>Hi<script>alert(1)</script></p>', 'html', new Set())).toThrow(MarkupError);
    expect(() => toParagraphs('<p onclick="x()">Hi</p>', 'html', new Set())).toThrow(MarkupError);
    expect(() => toParagraphs('<p style="color:red">Hi</p>', 'html', new Set())).toThrow(MarkupError);
  });
});

describe('a save that crossed an app’s edit', () => {
  it('keeps both when they changed different paragraphs', () => {
    const ours = CH.replace('sang', 'whistled');
    const theirs = CH.replace('Rain', 'Hail');
    expect(mergeChapter(CH, ours, theirs)).toEqual({ html: CH.replace('sang', 'whistled').replace('Rain', 'Hail'), displaced: [] });
  });

  it('keeps a paragraph the app added beside the one the writer is typing in', () => {
    const base = '<p>The cyclone came.</p>';
    const ours = '<p>The cyclone came. The radio went quiet.</p>';
    expect(mergeChapter(base, ours, '<p>Wind from the south.</p>' + base))
      .toEqual({ html: '<p>Wind from the south.</p>' + ours, displaced: [] });
    expect(mergeChapter(base, ours, base + '<p>Morning.</p>')).toEqual({ html: ours + '<p>Morning.</p>', displaced: [] });
  });

  it('keeps both when both added paragraphs at the same place, the writer’s first', () => {
    expect(mergeChapter(CH, CH + '<p>Mine.</p>', CH + '<p>Theirs.</p>')).toEqual({ html: CH + '<p>Mine.</p><p>Theirs.</p>', displaced: [] });
  });

  it('merges words in one paragraph only when they keep their distance', () => {
    const base = '<p>She walked to the shop at the end of the long road in the rain.</p>';
    expect(mergeParagraph(base, base.replace('walked', 'ran'), base.replace('rain', 'snow')))
      .toBe('<p>She ran to the shop at the end of the long road in the snow.</p>');
    expect(mergeParagraph(base, base.replace('the shop', 'a shop'), base.replace('shop at', 'store at'))).toBeNull();
  });

  it('lets the writer’s paragraph stand and sets the app’s aside when they clash', () => {
    const ours = CH.replace('sang', 'whistled');
    const theirs = CH.replace('sang', 'boiled');
    expect(mergeChapter(CH, ours, theirs)).toEqual({ html: ours, displaced: ['<p>The kettle boiled.</p>'] });
  });
});

describe('snapshots an app’s edit leaves', () => {
  it('hash text as NEO does, so its unchanged check agrees', () => {
    const src = readFileSync('vendor/neo/app/saving.js', 'utf8');
    const fn = src.slice(src.indexOf('function textHash'), src.indexOf('\n}\n', src.indexOf('function textHash')) + 2);
    const neo = runInNewContext(`(${fn})`) as (s: string) => string;
    for (const s of ['', 'The kettle sang.', CH, 'Ünïcødé — “quotes” 🐟']) expect(textHash(s)).toBe(neo(s));
  });
});
