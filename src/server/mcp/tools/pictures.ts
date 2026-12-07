import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { db } from '@/server/db/client';
import { home } from '@/server/home';
import { MAX_COVER, sniffImage } from '@/server/images';
import { library } from '@/server/library';
import { withinLimit } from '../core';
import { itemId, itemMeta, titleOf, ToolError, type Tool, type ToolContext } from './shared';

// Pictures come only from the writer: given in the chat, made at their request, or chosen on an
// upload page. None is ever picked from the site (docs/mcp-connector.md, Images and covers).

const UPLOADS_PER_DAY = 20;
const LINK_MINUTES = 15;
const USE_WITHIN = '1 hour';
const hash = (s: string) => createHash('sha256').update(s).digest('hex');
const EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
export type Purpose = 'home_section' | 'cover';
const purpose = z.enum(['home_section', 'cover']);

export class UploadError extends Error {
  constructor(public code: string, message: string) { super(message); }
}

// One picture, checked and kept where its purpose needs it: a home picture in the site's media,
// a cover waiting here until set_cover puts it in the library
export async function receive(uploadId: string, bytes: Uint8Array): Promise<void> {
  const type = sniffImage(bytes);
  if (!type) throw new UploadError('image_not_allowed', 'That isn’t a PNG, JPEG or WebP picture.');
  if (bytes.length > MAX_COVER) throw new UploadError('image_not_allowed', 'A picture can be 5 MB at most.');
  const [row] = await db()`select purpose from mcp_uploads where id = ${uploadId} and uploaded_at is null`;
  if (!row) throw new UploadError('upload_used', 'That picture has already been given.');
  if (row.purpose === 'home_section') {
    const media = await home().addMedia(bytes, type);
    await db()`update mcp_uploads set media_id = ${media}, type = ${type}, size = ${bytes.length}, uploaded_at = now() where id = ${uploadId}`;
  } else {
    await db()`update mcp_uploads set bytes = ${Buffer.from(bytes)}, type = ${type}, size = ${bytes.length}, uploaded_at = now() where id = ${uploadId}`;
  }
}

// An upload page's link: who asked, for what, and whether it can still be used
export async function linkFor(token: string) {
  const [row] = await db()`select u.id, u.purpose, u.item_id, u.uploaded_at, u.expires_at, c.revoked_at, k.name as app
    from mcp_uploads u join mcp_connections c on c.id = u.connection_id join mcp_clients k on k.id = c.client_id
    where u.link_hash = ${hash(token)}`;
  if (!row) return null;
  const meta = row.item_id ? await library().readBookMeta(row.item_id).catch(() => null) as Record<string, unknown> | null : null;
  return {
    id: row.id as string, purpose: row.purpose as Purpose, app: row.app as string,
    item: meta ? titleOf(meta) : null,
    state: row.uploaded_at ? 'used' as const : row.revoked_at || (row.expires_at as Date) < new Date() ? 'expired' as const : 'open' as const,
  };
}

async function countUpload(ctx: ToolContext) {
  if (!(await withinLimit('upload', ctx.caller.connectionId, UPLOADS_PER_DAY, 86400))) {
    throw new ToolError('rate_limited', 'Too many pictures today.', { retry_after: 3600 });
  }
}

async function forItem(p: Purpose, item: unknown): Promise<string | null> {
  if (p !== 'cover') return null;
  if (typeof item !== 'string') throw new ToolError('invalid_request', 'A cover needs item_id.');
  const meta = await itemMeta(item);
  if (meta.format === 'screenplay') throw new ToolError('invalid_request', 'Scripts have no cover here.');
  return item;
}

export const uploadImage: Tool = {
  name: 'upload_image', title: 'Upload a picture',
  description: 'A picture the writer gave you or asked you to make, as base64 (PNG, JPEG or WebP, 5 MB at most). Returns an image_id to use within the hour: in a home section’s picture field, or with set_cover. Covers are portrait 2:3, ideally 1200×1800. Never upload a picture taken from the site.',
  scope: 'goldfish:draft', readOnly: false,
  input: z.object({
    purpose, item_id: itemId.optional().describe('For a cover: whose'),
    data: z.string().min(16).max(7_200_000).describe('The picture, base64'),
    filename: z.string().max(200).optional(),
  }).strict(),
  async run(a, ctx) {
    const item = await forItem(a.purpose as Purpose, a.item_id);
    await countUpload(ctx);
    const bytes = new Uint8Array(Buffer.from(String(a.data).replace(/^data:[^,]*,/, ''), 'base64'));
    const [row] = await db()`insert into mcp_uploads (connection_id, purpose, item_id, expires_at)
      values (${ctx.caller.connectionId}, ${a.purpose as string}, ${item}, now() + interval '1 hour') returning id`;
    try { await receive(row.id as string, bytes); } catch (err) {
      await db()`delete from mcp_uploads where id = ${row.id}`;
      if (err instanceof UploadError) throw new ToolError(err.code, err.message);
      throw err;
    }
    return {
      result: { image_id: row.id, purpose: a.purpose, size: bytes.length, use_within_minutes: 60 },
      kind: 'edit', summary: `Uploaded a picture for ${a.purpose === 'cover' ? 'a cover' : 'the home page'}`, itemId: item,
    };
  },
};

export const createUploadLink: Tool = {
  name: 'create_image_upload_link', title: 'Make a picture upload link',
  description: `A single-use link (${LINK_MINUTES} minutes) for the writer to open and choose a picture, or for you to PUT the file to if you can read it. Then call get_upload.`,
  scope: 'goldfish:draft', readOnly: false,
  input: z.object({ purpose, item_id: itemId.optional() }).strict(),
  async run(a, ctx) {
    const item = await forItem(a.purpose as Purpose, a.item_id);
    await countUpload(ctx);
    const token = randomBytes(24).toString('base64url');
    const [row] = await db()`insert into mcp_uploads (connection_id, purpose, item_id, link_hash, expires_at)
      values (${ctx.caller.connectionId}, ${a.purpose as string}, ${item}, ${hash(token)}, now() + make_interval(mins => ${LINK_MINUTES})) returning id`;
    const url = `${ctx.base}/upload/${token}`;
    return {
      result: { upload_id: row.id, url, put_url: `${ctx.base}/api/mcp/upload/${token}`, expires_in_minutes: LINK_MINUTES },
      kind: 'edit', summary: `Made an upload link for ${a.purpose === 'cover' ? 'a cover' : 'a home page picture'}`, itemId: item,
    };
  },
};

export const getUpload: Tool = {
  name: 'get_upload', title: 'Check an upload link',
  description: 'Whether the picture has come through an upload link yet, and its image_id once it has.',
  scope: 'goldfish:draft', readOnly: true,
  input: z.object({ upload_id: z.string().uuid() }).strict(),
  async run(a, ctx) {
    const [row] = await db()`select id, purpose, uploaded_at, expires_at from mcp_uploads where id = ${a.upload_id as string} and connection_id = ${ctx.caller.connectionId}`;
    if (!row) throw new ToolError('not_found', 'No such upload.');
    if (!row.uploaded_at) {
      if ((row.expires_at as Date) < new Date()) throw new ToolError('not_found', 'That link expired unused. Make another if the writer still wants to give a picture.');
      throw new ToolError('upload_pending', 'The picture hasn’t come yet. Ask the writer to choose it on the page, then check again.');
    }
    return { result: { image_id: row.id, purpose: row.purpose }, kind: 'read', summary: 'Checked an upload link' };
  },
};

export const setCover: Tool = {
  name: 'set_cover', title: 'Set a cover',
  description: [
    'Only when the writer asks for a different cover. image: an image_id from upload_image or get_upload (purpose cover, this item), or "default" for the built-in Goldfish cover;',
    'with "default", new_design: true draws another design. If the item has its own cover picture, ask the writer, then pass replace_existing: true: the old picture is deleted.',
    'On a published item, the new cover goes live with the next publish.',
  ].join(' '),
  scope: 'goldfish:draft', readOnly: false, destructive: true,
  input: z.object({
    item_id: itemId, image: z.union([z.literal('default'), z.string().uuid()]),
    new_design: z.boolean().optional(), replace_existing: z.boolean().optional(),
  }).strict(),
  async run(a, ctx) {
    const id = a.item_id as string;
    const meta = await itemMeta(id);
    const own = !!meta.coverImage && meta.coverMode !== 'abstract' && meta.coverMode !== 'painted';
    const was = { coverImage: meta.coverImage ?? null, coverMode: meta.coverMode ?? null, coverSeed: meta.coverSeed ?? null };
    let said: string;
    if (a.image === 'default') {
      if (a.new_design) meta.coverSeed = id + ':' + Date.now().toString(36) + ':' + randomBytes(2).toString('hex');
      meta.coverMode = 'abstract';
      said = a.new_design ? 'another design of the built-in cover' : 'the built-in cover';
    } else {
      if (own && a.replace_existing !== true) {
        throw new ToolError('cover_exists', `“${titleOf(meta)}” has its own cover picture. Ask the writer whether to replace it (the old picture is deleted), then pass replace_existing: true.`);
      }
      const [up] = await db()`update mcp_uploads set used_at = now()
        where id = ${a.image as string} and connection_id = ${ctx.caller.connectionId} and purpose = 'cover' and item_id = ${id}
          and bytes is not null and used_at is null and uploaded_at > now() - ${USE_WITHIN}::interval
        returning bytes, type`;
      if (!up) throw new ToolError('image_not_allowed', 'That image_id isn’t a cover you uploaded for this item in the last hour, or it was used already.');
      const fname = await library().setCover(id, EXT[up.type as string] ?? 'jpg', new Uint8Array(up.bytes as Buffer));
      if (!fname) throw new ToolError('not_found', `No item ${id}.`);
      await db()`update mcp_uploads set bytes = null where id = ${a.image as string}`;
      meta.coverImage = fname;
      meta.coverMode = 'image';
      said = 'the writer’s picture';
    }
    const r = await library().writeBookMeta(id, meta, Array.isArray(meta.chapterOrder) ? meta.chapterOrder : []);
    if (r && typeof r === 'object' && 'unseen' in (r as object)) throw new ToolError('busy', 'Chapters were just added elsewhere. Try again.');
    const change: Record<string, { from: unknown; to: unknown }> = {};
    for (const k of ['coverImage', 'coverMode', 'coverSeed'] as const) if (was[k] !== (meta[k] ?? null)) change[k] = { from: was[k], to: meta[k] ?? null };
    return {
      result: { item_id: id, cover: a.image === 'default' ? 'built-in' : 'own', note: 'On a published item this goes live with the next publish; prepare_publish shows it.' },
      kind: 'edit', summary: `Set the cover of “${titleOf(meta)}” to ${said}`, itemId: id, change: { meta: change },
    };
  },
};

export const PICTURE_TOOLS: Tool[] = [uploadImage, createUploadLink, getUpload, setCover];
