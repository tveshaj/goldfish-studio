import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { CLEAR_VERSION, CLEANUP_SECONDS, clearConfiguration, fileInventory, verifyClear } from './clear-runtime.mjs';

const [operation, directory, workspace, deviceId] = process.argv.slice(2);
let active;
let stopping = false;
process.on('SIGTERM', async () => {
  if (stopping) return;
  stopping = true;
  try {
    if (active && !(await active.flushLicenses())) console.error('Clear usage telemetry is pending after cancellation.');
  } catch (error) { console.error('Clear could not flush usage telemetry after cancellation', error); }
  finally { process.exit(1); }
});
try {
  const missing = clearConfiguration();
  if (missing.length) throw new Error('Configure ' + missing.join(', ') + ' on the server first.');
  if (operation !== 'setup' && operation !== 'clean') throw new Error('Unknown Clear operation.');
  if (operation === 'clean' && !(await verifyClear(directory))) throw new Error('Download and verify the Clear model again in Settings.');
  const { Clear, DesertAnt } = await import(pathToFileURL(path.join(directory, 'node_modules/@desert-ant-labs/clear/node.js')).href);
  if (process.env.DAL_API_KEY || process.env.DAL_DEVICE_ID_SECRET) {
    DesertAnt.configure({ apiKey: process.env.DAL_API_KEY, deviceIdSecret: process.env.DAL_DEVICE_ID_SECRET });
  }
  const clear = active = await Clear.load({
    directory: path.join(directory, 'weights'),
    onProgress: operation === 'setup' ? (progress) => {
      if (!Number.isFinite(progress) || progress < 0 || progress > 1) throw new Error('Clear reported invalid download progress.');
      process.send?.({ progress });
    } : undefined,
  });
  try {
    if (!clear.isDownloaded()) throw new Error('Clear did not finish downloading.');
    if (operation === 'setup') {
      const files = await fileInventory(path.join(directory, 'weights'));
      await writeFile(path.join(directory, 'ready.json'), JSON.stringify({ version: CLEAR_VERSION, files }), { mode: 0o600 });
    } else {
      if (!/^[0-9a-f-]{36}$/i.test(deviceId || '')) throw new Error('A browser device identifier is required for Clear licensing.');
      const input = await readFile(path.join(workspace, 'input.f32'));
      if (!input.length || input.length % 4 || input.length > CLEANUP_SECONDS * 48_000 * 4) {
        throw new Error('Recording cleanup supports recordings up to ten minutes.');
      }
      const samples = new Float32Array(input.buffer.slice(input.byteOffset, input.byteOffset + input.byteLength));
      const result = await clear.enhance(samples, 48_000, { deviceId, targetLUFS: 'applePodcasts' });
      if (!(result.samples instanceof Float32Array) || result.sampleRate !== 48_000
          || Math.abs(result.samples.length - samples.length) > 48_000 || !result.samples.every(Number.isFinite)) {
        throw new Error('Clear returned an invalid recording.');
      }
      await writeFile(path.join(workspace, 'output.f32'), Buffer.from(result.samples.buffer, result.samples.byteOffset, result.samples.byteLength), { mode: 0o600 });
    }
  } finally {
    try {
      if (!(await clear.flushLicenses())) console.error('Clear usage telemetry is pending. Check server connectivity to Desert Ant.');
    } finally { clear.dispose(); active = undefined; }
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Clear could not complete the operation.');
  process.exitCode = 1;
}
