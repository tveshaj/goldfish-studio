import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { isWriter } from '@/server/auth';
import { getDraft, type Draft } from '@/server/publish';

// The writer's preview of a book or article: the draft as it would read on the site.
// For the writer alone, and never for search engines.

export const previewPath = (bookId: string, chapterId?: string) =>
  `/preview/${encodeURIComponent(bookId)}${chapterId ? `/${encodeURIComponent(chapterId)}` : ''}`;

export async function writersDraft(bookId: string): Promise<Draft> {
  if (!(await isWriter())) notFound();
  const draft = await getDraft(bookId);
  if (!draft) notFound();
  return draft;
}

export async function previewMetadata(bookId: string, name?: string): Promise<Metadata> {
  const robots = { index: false, follow: false };
  if (!(await isWriter())) return { robots };
  const draft = await getDraft(bookId);
  return { title: `Preview · ${name || draft?.title || 'Draft'}`, robots };
}

export const banner = (draft: Draft, livePath: string | null) => livePath
  ? { note: 'This is a preview of your draft. Readers see the published version.', href: livePath, link: 'See the published page' }
  : { note: draft.livePath ? 'This is a preview of your draft. This part of it is not on the site yet.' : 'This is a preview of your draft. It is not on the site yet.' };
