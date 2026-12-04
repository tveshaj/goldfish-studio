import { afterEach, expect, it, vi } from 'vitest';
import { RecordingError } from '@/server/narration/recordings';

const setup = vi.hoisted(() => ({ accept: vi.fn(), install: vi.fn() }));
vi.mock('@/server/narration/clear', () => ({
  acceptClearTerms: setup.accept,
  installClear: setup.install,
  clearLock: (work: () => Promise<void>) => work(),
  cleanupEnabled: vi.fn(),
  cleanupStatus: vi.fn(),
  deleteClear: vi.fn(),
}));
import { POST } from '@/app/api/gf-studio/site/narration/cleanup/model/route';

afterEach(() => vi.resetAllMocks());

const request = () => new Request('http://localhost/api/gf-studio/site/narration/cleanup/model', {
  method: 'POST', body: JSON.stringify({ acceptTerms: 'https://license.desertant.com/1.2' }),
});

it('streams actual setup stages before completing instead of waiting for a JSON response', async () => {
  let finish!: () => void;
  const completed = new Promise<void>((resolve) => { finish = resolve; });
  setup.install.mockImplementation(async (_signal, report) => {
    report({ stage: 'runtime' });
    report({ stage: 'download', progress: 0.4 });
    await completed;
    report({ stage: 'verify' });
  });
  const response = await POST(request());
  expect(response.headers.get('content-type')).toBe('application/x-ndjson');
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  expect(decoder.decode((await reader.read()).value)).toContain('"runtime"');
  expect(decoder.decode((await reader.read()).value)).toContain('"progress":0.4');
  finish();
  let remainder = '';
  while (true) {
    const part = await reader.read();
    if (part.done) break;
    remainder += decoder.decode(part.value);
  }
  expect(remainder).toContain('"verify"');
  expect(remainder).toContain('"done":true');
});

it('reports setup failure without emitting a successful completion', async () => {
  setup.install.mockRejectedValue(new RecordingError('Download fixture failed.'));
  const response = await POST(request());
  const body = await response.text();
  expect(body).toContain('"error":"Download fixture failed."');
  expect(body).not.toContain('"done":true');
});

it('cancels the installer when its response stream is cancelled', async () => {
  let cancelled!: () => void;
  const stopped = new Promise<void>((resolve) => { cancelled = resolve; });
  setup.install.mockImplementation((signal: AbortSignal) => new Promise<void>((_resolve, reject) => {
    signal.addEventListener('abort', () => {
      cancelled();
      reject(new RecordingError('Cancelled.'));
    }, { once: true });
  }));
  const response = await POST(request());
  await response.body!.cancel();
  await stopped;
  expect(setup.install.mock.calls[0][0].aborted).toBe(true);
});
