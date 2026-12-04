import type postgres from 'postgres';
import { afterEach, expect, it, vi } from 'vitest';
import { changeNarrationSetting, narrationSettings } from '@/server/narration/settings';
import { GET } from '@/app/narration/[id]/route';

afterEach(() => vi.unstubAllEnvs());

const stored = (async () => [
  { key: 'narration_enabled', value: '1' },
  { key: 'narration_ai_enabled', value: '1' },
]) as unknown as postgres.Sql;

it('reports narration as on when the server allows it', async () => {
  expect(await narrationSettings(stored)).toEqual({ available: true, enabled: true, aiEnabled: true });
});

it('reports narration as off, whatever is stored, on a server with GOLDFISH_NARRATION=off', async () => {
  vi.stubEnv('GOLDFISH_NARRATION', 'off');
  expect(await narrationSettings(stored)).toEqual({ available: false, enabled: false, aiEnabled: false });
});

it('refuses to turn narration on, and hides recordings from readers, when it is off', async () => {
  vi.stubEnv('GOLDFISH_NARRATION', 'off');
  await expect(changeNarrationSetting('enabled', true)).rejects.toThrow('isn’t available');
  const response = await GET(new Request('http://localhost/narration/x'), { params: Promise.resolve({ id: 'x' }) });
  expect(response.status).toBe(404);
});
