import { z } from 'zod';
import { library } from '@/server/library';
import { LibraryError } from '@/server/library/store';
import { entriesOf, isArticle } from '@/server/publish/structure';
import type { AuditKind } from '../audit';
import type { Scope } from '../core';
import { blocks, toMarkdown } from '../markup';
import type { Caller } from '../oauth';

// What every tool shares: its shape, its errors, and how it finds an item and a chapter.

export class ToolError extends Error {
  constructor(public code: string, message: string, public extra: Record<string, unknown> = {}) { super(message); }
}

export interface ToolContext { caller: Caller; base: string }
export interface ToolResult {
  result: unknown; kind: AuditKind; summary: string; detail?: string; itemId?: string | null; chapterId?: string | null;
  /** pictures shown with the answer (a publish preview's cover) */
  images?: { data: string; mimeType: string }[];
  /** kept in the History with the call (a publish: the review, the writer's reply) */
  change?: Record<string, unknown>;
}

export interface Tool {
  name: string;
  title: string;
  description: string;
  scope: Scope;
  input: z.ZodObject;
  readOnly: boolean;
  destructive?: boolean;
  run(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult>;
}

export const itemId = z.string().min(1).max(200).describe('An item id from list_items, e.g. book-1ACab or article-1ABab');
export const chapterId = z.string().min(1).max(200).describe('A chapter id from get_item');
export const format = z.enum(['markdown', 'html']).default('markdown');

export type Meta = Record<string, unknown>;

export async function itemMeta(id: string): Promise<Meta> {
  let meta: Meta | null = null;
  try { meta = (await library().readBookMeta(id)) as Meta | null; } catch (err) {
    if (err instanceof LibraryError) throw new ToolError('not_found', `No item ${id}. Use list_items.`);
    throw err;
  }
  if (!meta || meta.kind) throw new ToolError('not_found', `No item ${id}. Use list_items.`);
  return meta;
}

export const titleOf = (meta: Meta) => (typeof meta.title === 'string' && meta.title.trim()) || 'Untitled';
export const typeOf = (meta: Meta) => (isArticle(meta) ? 'article' : 'book');
export const chapterLabel = (e: { label: string; title: string }) => [e.label, e.title ? `“${e.title}”` : ''].filter(Boolean).join(' ') || 'the text';

export function requireChapter(meta: Meta, id: string, chapter: string) {
  const entry = entriesOf(meta).find((e) => e.id === chapter);
  if (!entry) throw new ToolError('not_found', `No chapter ${chapter} in ${id}. Use get_item.`);
  return entry;
}

export const paragraphs = (html: string, fmt: 'markdown' | 'html') =>
  blocks(html).map((b) => ({ ref: b.ref, text: fmt === 'markdown' ? toMarkdown(b.html) : b.html }));

