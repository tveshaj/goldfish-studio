import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHash, randomBytes } from 'node:crypto';
import postgres from 'postgres';
import { z } from 'zod';
import { allowedRedirect, isBlockedIp } from '@/server/mcp/clients';
import { namesResource, normalizeScope, transportAllowed } from '@/server/mcp/core';
import { blocks, toMarkdown } from '@/server/mcp/markup';
import { normalizeUserCode } from '@/server/mcp/oauth';
import { redact } from '@/server/mcp/audit';
import { serverName } from '@/server/mcp/connections';
import { TOOLS, toolsFor } from '@/server/mcp/tools';

// The connector's surface is pinned here. Adding a tool, changing its scope or widening its
// input is a deliberate change to this list, reviewed with it (docs/mcp-connector.md, Guardrails).
const CATALOGUE: Record<string, { scope: string; input: string[] }> = {
  list_items: { scope: 'goldfish:read', input: ['query', 'state', 'type'] },
  get_item: { scope: 'goldfish:read', input: ['item_id'] },
  read_chapter: { scope: 'goldfish:read', input: ['chapter_id', 'format', 'item_id', 'which'] },
  search_library: { scope: 'goldfish:read', input: ['item_id', 'limit', 'query'] },
  list_snapshots: { scope: 'goldfish:read', input: ['item_id'] },
  read_snapshot: { scope: 'goldfish:read', input: ['chapter_id', 'format', 'item_id', 'snapshot'] },
  get_publication: { scope: 'goldfish:read', input: ['item_id'] },
  list_taxonomy: { scope: 'goldfish:read', input: [] },
  site_analytics: { scope: 'goldfish:read', input: ['days'] },
  create_item: { scope: 'goldfish:draft', input: ['author', 'subtitle', 'title', 'type'] },
  add_chapter: { scope: 'goldfish:draft', input: ['after_chapter_id', 'content', 'format', 'item_id', 'kind', 'title'] },
  write_chapter: { scope: 'goldfish:draft', input: ['chapter_id', 'content', 'format', 'item_id'] },
  insert_paragraphs: { scope: 'goldfish:draft', input: ['after', 'chapter_id', 'content', 'format', 'item_id'] },
  replace_paragraph: { scope: 'goldfish:draft', input: ['chapter_id', 'content', 'format', 'item_id', 'ref'] },
  delete_paragraphs: { scope: 'goldfish:draft', input: ['chapter_id', 'item_id', 'refs'] },
  replace_text: { scope: 'goldfish:draft', input: ['chapter_id', 'find', 'item_id', 'ref', 'replace'] },
  edit_chapter: { scope: 'goldfish:draft', input: ['chapter_id', 'edits', 'item_id'] },
  rename_chapter: { scope: 'goldfish:draft', input: ['chapter_id', 'item_id', 'title'] },
  update_item: { scope: 'goldfish:draft', input: ['author', 'item_id', 'subtitle', 'title'] },
  prepare_publish: { scope: 'goldfish:publish', input: ['details', 'item_id', 'publish', 'unpublish'] },
  publish: { scope: 'goldfish:publish', input: ['confirmed_by_writer', 'preview', 'publish_token', 'writer_reply'] },
  list_home_section_types: { scope: 'goldfish:read', input: [] },
  get_home: { scope: 'goldfish:read', input: ['which'] },
  add_home_section: { scope: 'goldfish:draft', input: ['after_section_id', 'base_version', 'data', 'overwrite_open_draft', 'type'] },
  update_home_section: { scope: 'goldfish:draft', input: ['base_version', 'data', 'overwrite_open_draft', 'section_id'] },
  move_home_section: { scope: 'goldfish:draft', input: ['after_section_id', 'base_version', 'overwrite_open_draft', 'section_id'] },
  remove_home_section: { scope: 'goldfish:draft', input: ['base_version', 'overwrite_open_draft', 'section_id'] },
  replace_home_sections: { scope: 'goldfish:draft', input: ['base_version', 'overwrite_open_draft', 'sections'] },
  prepare_home_publish: { scope: 'goldfish:publish', input: [] },
  publish_home: { scope: 'goldfish:publish', input: ['confirmed_by_writer', 'preview', 'publish_token', 'writer_reply'] },
  upload_image: { scope: 'goldfish:draft', input: ['data', 'filename', 'item_id', 'purpose'] },
  create_image_upload_link: { scope: 'goldfish:draft', input: ['item_id', 'purpose'] },
  get_upload: { scope: 'goldfish:draft', input: ['upload_id'] },
  set_cover: { scope: 'goldfish:draft', input: ['image', 'item_id', 'new_design', 'replace_existing'] },
};

describe('the tool catalogue', () => {
  it('is exactly the reviewed list, every input closed to unknown fields', () => {
    const actual = Object.fromEntries(TOOLS.map((t) => {
      const schema = z.toJSONSchema(t.input) as { properties?: Record<string, unknown>; additionalProperties?: unknown };
      expect(schema.additionalProperties, `${t.name} must refuse unknown fields`).toBe(false);
      return [t.name, { scope: t.scope, input: Object.keys(schema.properties ?? {}).sort() }];
    }));
    expect(actual).toEqual(CATALOGUE);
  });

  it('gives each connection only the tools of its access: read, drafts, or publishing', () => {
    expect(toolsFor('goldfish:read').every((t) => t.scope === 'goldfish:read')).toBe(true);
    expect(toolsFor('goldfish:draft').every((t) => t.scope !== 'goldfish:publish')).toBe(true);
    expect(toolsFor('goldfish:draft').map((t) => t.name)).not.toEqual(expect.arrayContaining(['publish']));
    expect(toolsFor('goldfish:publish').length).toBe(TOOLS.length);
  });

  it('refuses arguments it does not know', () => {
    const list = TOOLS.find((t) => t.name === 'list_items')!;
    expect(list.input.safeParse({ sneaky: 1 }).success).toBe(false);
  });
});

describe('who may connect, and from where', () => {
  const resolve = (map: Record<string, string[]>) => async (host: string) => {
    if (!map[host]) throw new Error('no such host');
    return map[host];
  };

  it('sends an app back only to a safe address', async () => {
    const dns = resolve({ 'claude.ai': ['160.79.104.10'], 'evil.example': ['10.0.0.8'], 'mixed.example': ['8.8.8.8', '192.168.1.2'] });
    for (const ok of ['https://claude.ai/api/mcp/auth_callback', 'http://127.0.0.1:33418/callback', 'http://localhost:6274/oauth/callback', 'http://[::1]:9000/cb', 'cursor://anysphere.cursor-retrieval/oauth/callback', 'com.example.app:/cb']) {
      expect(await allowedRedirect(ok, dns), ok).toBe(true);
    }
    for (const bad of ['https://evil.example/cb', 'https://mixed.example/cb', 'https://10.0.0.1/cb', 'https://nowhere.invalid/cb', 'http://claude.ai/cb',
      'https://claude.ai/cb#frag', 'javascript:alert(1)', 'data:text/html,x', 'file:///etc/passwd', 'https://user:pw@claude.ai/cb', 'x'.repeat(3000), 7]) {
      expect(await allowedRedirect(bad, dns), String(bad).slice(0, 40)).toBe(false);
    }
  });

  it('knows private and reserved addresses', () => {
    for (const ip of ['10.1.2.3', '127.0.0.1', '169.254.1.1', '172.16.0.1', '172.31.9.9', '192.168.0.1', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1', 'nonsense']) expect(isBlockedIp(ip), ip).toBe(true);
    for (const ip of ['8.8.8.8', '160.79.104.10', '172.32.0.1', '2606:4700::1111']) expect(isBlockedIp(ip), ip).toBe(false);
  });

  it('allows HTTPS, and plain HTTP only on this computer', () => {
    expect(transportAllowed('https://writer.example')).toBe(true);
    expect(transportAllowed('http://localhost:3000')).toBe(true);
    expect(transportAllowed('http://127.0.0.1:3000')).toBe(true);
    expect(transportAllowed('http://writer.example')).toBe(false);
  });

  it('grants read unless draft is asked for, and only names its own resource', () => {
    expect(normalizeScope(undefined)).toBe('goldfish:read');
    expect(normalizeScope('goldfish:read goldfish:draft')).toBe('goldfish:draft');
    expect(normalizeScope('goldfish:publish goldfish:read')).toBe('goldfish:publish');
    expect(normalizeScope('admin')).toBeNull();
    expect(namesResource(undefined, 'https://w.example')).toBe(true);
    expect(namesResource('https://w.example/api/mcp/', 'https://w.example')).toBe(true);
    expect(namesResource('https://other.example/api/mcp', 'https://w.example')).toBe(false);
  });

  it('names the studio after its site, as every app’s settings accept', () => {
    expect(serverName('Amrita Panda')).toBe('amrita-panda-goldfish');
    expect(serverName('Notes from the Coast: Odisha’s Stories')).toBe('notes-from-the-coast-odisha-s-stories-goldfish');
    expect(serverName('Goldfish Studio')).toBe('goldfish-studio');
    expect(serverName('Монолог')).toBe('goldfish');
  });

  it('reads a device code however it is typed', () => {
    expect(normalizeUserCode('wdjb mjht')).toBe('WDJB-MJHT');
    expect(normalizeUserCode('WDJB-MJHT')).toBe('WDJB-MJHT');
    expect(normalizeUserCode('WDJB')).toBe('');
  });

  it('keeps long arguments out of the History', () => {
    expect(redact({ item_id: 'book-1', content: 'x'.repeat(5000), list: Array(200).fill('word') })).toEqual({
      item_id: 'book-1', content: '[5000 characters]', list: '[1401 characters of list]',
    });
  });
});

describe('a chapter as the connector shows it', () => {
  it('splits it into paragraphs with refs, and carries what Markdown cannot say', () => {
    const html = '<p>When you <em>actually</em> watch &amp; wait.</p><p class="scene-break">***</p><p class="poetry">Line<br>two <span class="ph-mark">TK</span></p>';
    const b = blocks(html);
    expect(b.map((x) => x.html).join('')).toBe(html);
    expect(b.map((x) => x.ref)).toEqual([expect.stringMatching(/^p1~[0-9a-f]{6}$/), expect.stringMatching(/^p2~/), expect.stringMatching(/^p3~/)]);
    expect(b.map((x) => toMarkdown(x.html))).toEqual([
      'When you *actually* watch & wait.',
      '***',
      '<!--gf:{"t":"p","a":{"class":"poetry"}}-->Line\ntwo <!--gf:{"t":"span","a":{"class":"ph-mark"}}-->TK<!--/gf-->',
    ]);
    // the same paragraph, wherever it is, has the same hash: refs tell them apart by position
    expect(new Set(blocks('<p>a</p><p>a</p>').map((x) => x.ref.split('~')[1])).size).toBe(1);
  });
});

// ---- the OAuth server against Postgres ----

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('connections (postgres)', () => {
  const sql = postgres(url ?? 'postgres://unused', { max: 1, onnotice: () => {} });
  const BASE = 'https://writer.example';
  let oauth: typeof import('@/server/mcp/oauth');
  let clients: typeof import('@/server/mcp/clients');
  let views: typeof import('@/server/mcp/connections');

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    oauth = await import('@/server/mcp/oauth');
    clients = await import('@/server/mcp/clients');
    views = await import('@/server/mcp/connections');
  });

  beforeEach(async () => {
    await sql`truncate mcp_clients, mcp_connections, mcp_tokens, mcp_audit, mcp_rate_hits, site_settings cascade`;
    await sql`insert into site_settings (key, value) values ('mcp_enabled', '1')`;
    delete (globalThis as { __goldfishEpoch?: unknown }).__goldfishEpoch;
  });

  async function signIn(scope = 'goldfish:draft', access = 'draft') {
    const client = await clients.registerClient({ client_name: 'Claude', redirect_uris: ['http://127.0.0.1:9999/cb'] }, '1.2.3.4');
    const verifier = randomBytes(32).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const checked = await oauth.checkAuthorize({ response_type: 'code', client_id: client.id, redirect_uri: 'http://127.0.0.1:9999/cb', code_challenge: challenge, code_challenge_method: 'S256', state: 's1', scope }, BASE);
    if (!checked.ok) throw new Error(checked.description);
    const r = checked.request;
    const consent = await oauth.startConsent({ mode: 'code', clientId: r.clientId, clientName: r.clientName, redirectUri: r.redirectUri, state: r.state, challenge: r.challenge, scope: r.scope, resource: r.resource });
    const decided = await oauth.decide(consent, true, access, BASE);
    if (decided.kind !== 'redirect') throw new Error('expected a redirect');
    const back = new URL(decided.to);
    expect(back.searchParams.get('state')).toBe('s1');
    expect(back.searchParams.get('iss')).toBe(BASE);
    const tokens = await oauth.exchangeCode({ code: back.searchParams.get('code')!, code_verifier: verifier, client_id: client.id, redirect_uri: 'http://127.0.0.1:9999/cb' }, BASE);
    return { client, tokens, consent, code: back.searchParams.get('code')!, verifier };
  }

  it('signs an app in, once, and lets its token reach /api/mcp', async () => {
    const { tokens, consent, code, verifier, client } = await signIn();
    expect(tokens.scope).toBe('goldfish:draft');
    const caller = await oauth.authenticate(`Bearer ${tokens.access_token}`, BASE);
    expect(caller).toMatchObject({ clientName: 'Claude', scope: 'goldfish:draft' });
    // the code, and the sign-in page, work once
    await expect(oauth.exchangeCode({ code, code_verifier: verifier, client_id: client.id }, BASE)).rejects.toMatchObject({ code: 'invalid_grant' });
    await expect(oauth.decide(consent, true, 'draft', BASE)).rejects.toMatchObject({ code: 'expired' });
    // a token for another server is not this one's
    expect(await oauth.authenticate(`Bearer ${tokens.access_token}`, 'https://other.example')).toMatchObject({ error: 'invalid_token' });
    expect((await views.connectionViews()).map((c) => [c.app, c.access])).toEqual([['Claude', 'edit']]);
  });

  it('gives no more than was asked for, and less when the writer says so', async () => {
    expect((await signIn('goldfish:read', 'draft')).tokens.scope).toBe('goldfish:read');
    expect((await signIn('goldfish:draft', 'publish')).tokens.scope).toBe('goldfish:draft');
    expect((await signIn('goldfish:draft', 'read')).tokens.scope).toBe('goldfish:read');
    expect((await signIn('goldfish:publish', 'draft')).tokens.scope).toBe('goldfish:draft');
    expect((await signIn('goldfish:publish', 'publish')).tokens.scope).toBe('goldfish:publish');
  });

  it('refuses a wrong PKCE verifier', async () => {
    const client = await clients.registerClient({ client_name: 'X', redirect_uris: ['http://127.0.0.1:9999/cb'] }, '1.2.3.4');
    const challenge = createHash('sha256').update('a'.repeat(43)).digest('base64url');
    const consent = await oauth.startConsent({ mode: 'code', clientId: client.id, clientName: 'X', redirectUri: 'http://127.0.0.1:9999/cb', state: '', challenge, scope: 'goldfish:read', resource: `${BASE}/api/mcp` });
    const decided = await oauth.decide(consent, true, 'read', BASE);
    const code = new URL((decided as { to: string }).to).searchParams.get('code')!;
    await expect(oauth.exchangeCode({ code, code_verifier: 'b'.repeat(43) }, BASE)).rejects.toMatchObject({ code: 'invalid_grant' });
  });

  it('rotates refresh tokens, and ends the connection when an old one comes back', async () => {
    const { tokens } = await signIn();
    const next = await oauth.refresh({ refresh_token: tokens.refresh_token }, BASE);
    expect(await oauth.authenticate(`Bearer ${next.access_token}`, BASE)).toHaveProperty('connectionId');
    await expect(oauth.refresh({ refresh_token: tokens.refresh_token }, BASE)).rejects.toMatchObject({ code: 'invalid_grant' });
    expect(await oauth.authenticate(`Bearer ${next.access_token}`, BASE)).toMatchObject({ error: 'invalid_token' });
    expect(await views.connectionViews()).toEqual([]);
  });

  it('ends every connection when the password changes, or on Disconnect all', async () => {
    const a = await signIn();
    await sql`insert into site_settings (key, value) values ('session_epoch', '7') on conflict (key) do update set value = '7'`;
    delete (globalThis as { __goldfishEpoch?: unknown }).__goldfishEpoch;
    expect(await oauth.authenticate(`Bearer ${a.tokens.access_token}`, BASE)).toMatchObject({ error: 'invalid_token' });
    const b = await signIn();
    // (the connection the password change ended is marked too)
    expect(await oauth.revokeAll()).toBe(2);
    expect(await oauth.authenticate(`Bearer ${b.tokens.access_token}`, BASE)).toMatchObject({ error: 'invalid_token' });
  });

  it('connects a device once the writer approves its code', async () => {
    const client = await clients.registerClient({ client_name: 'Gemini CLI', redirect_uris: ['http://127.0.0.1:9999/cb'] }, '1.2.3.4');
    const d = await oauth.startDevice({ client_id: client.id, scope: 'goldfish:draft' }, BASE);
    await expect(oauth.pollDevice({ device_code: d.device_code })).rejects.toMatchObject({ code: 'authorization_pending' });
    await expect(oauth.pollDevice({ device_code: d.device_code })).rejects.toMatchObject({ code: 'slow_down' });
    await expect(oauth.findDevice('ZZZZ-ZZZZ', '9.9.9.9')).rejects.toMatchObject({ code: 'invalid_code' });
    const found = await oauth.findDevice(d.user_code.toLowerCase(), '9.9.9.9');
    const consent = await oauth.startConsent({ mode: 'device', clientId: found.clientId, clientName: found.clientName, scope: found.scope, deviceHash: found.deviceHash });
    expect(await oauth.decide(consent, true, 'draft', BASE)).toEqual({ kind: 'device', approved: true, clientName: 'Gemini CLI' });
    await sql`update mcp_tokens set data = data || '{"lastPoll":0}'::jsonb where kind = 'device'`;
    const tokens = await oauth.pollDevice({ device_code: d.device_code });
    expect(tokens.scope).toBe('goldfish:draft');
    await expect(oauth.pollDevice({ device_code: d.device_code })).rejects.toMatchObject({ code: 'invalid_grant' });
    expect((await views.connectionViews())[0]).toMatchObject({ app: 'Gemini CLI', via: 'device' });
  });

  it('stops guessing at device codes', async () => {
    for (let i = 0; i < 5; i++) await expect(oauth.findDevice('ZZZZ-ZZZZ', '6.6.6.6')).rejects.toMatchObject({ code: 'invalid_code' });
    await expect(oauth.findDevice('ZZZZ-ZZZZ', '6.6.6.6')).rejects.toMatchObject({ code: 'slow_down' });
  });

  it('caps how many apps can register from one address', async () => {
    for (let i = 0; i < 10; i++) await clients.registerClient({ client_name: `A${i}`, redirect_uris: ['http://127.0.0.1:1/cb'] }, '5.5.5.5');
    await expect(clients.registerClient({ client_name: 'one more', redirect_uris: ['http://127.0.0.1:1/cb'] }, '5.5.5.5')).rejects.toMatchObject({ code: 'slow_down' });
  });
});
