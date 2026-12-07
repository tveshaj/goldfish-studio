import { beforeEach, expect, it, vi } from 'vitest';
import { memoryBackend } from '@/server/library/files';
import { createLibrary } from '@/server/library/store';

const mocks = vi.hoisted(() => ({ library: vi.fn() }));
vi.mock('@/server/library', () => ({ library: mocks.library, backend: vi.fn() }));
vi.mock('@/server/db/client', () => ({ db: vi.fn() }));
vi.mock('@/server/moved', () => ({ redirects: vi.fn() }));
vi.mock('@/server/publish', () => ({ publisher: vi.fn() }));

import { POST } from '@/app/api/gf-studio/library/rpc/route';

let backend: ReturnType<typeof memoryBackend>;

beforeEach(() => {
  backend = memoryBackend();
  mocks.library.mockReturnValue(createLibrary(backend));
});

const call = (method: string, ...args: unknown[]) => POST(new Request('http://localhost/api/gf-studio/library/rpc', {
  method: 'POST',
  body: JSON.stringify({ method, args }),
}));

it('marks conversion failures as retryable while preserving ordinary validation errors', async () => {
  const retired = 'book-old-post';
  const retiredArticle = 'article-old-id';
  await backend.tx((f) => f.write('goldfish-retired-article-ids.json', JSON.stringify([retired, retiredArticle])));
  for (const response of [
    await call('writeLibrary', { shelves: [{ bookIds: [retired] }] }),
    await call('writeChapter', retired, 'ch-1', 'words'),
    await call('deleteChapter', retired, 'ch-1'),
    await call('snapshotRemove', retired, 'snapshot-1'),
    await call('writeChapter', retiredArticle, 'ch-1', 'words'),
  ]) {
    expect(response.status).toBe(503);
    expect(response.headers.get('X-Goldfish-Error')).toBe('article-conversion');
    expect(await response.json()).toHaveProperty('error');
  }
  await backend.tx((f) => f.write('book-unconverted/book.json', JSON.stringify({ goldfish: { type: 'post' } })));
  const unconverted = await call('writeBookMeta', 'book-unconverted', {});
  expect(unconverted.status).toBe(503);
  expect(unconverted.headers.get('X-Goldfish-Error')).toBe('article-conversion');

  const invalid = await call('writeChapter', '../invalid', 'ch-1', 'words');
  expect(invalid.status).toBe(400);
  expect(invalid.headers.get('X-Goldfish-Error')).toBeNull();
  const missing = await call('writeChapter', 'book-missing', 'ch-1', 'words');
  expect(missing.status).toBe(400);
  expect(missing.headers.get('X-Goldfish-Error')).toBeNull();
});
