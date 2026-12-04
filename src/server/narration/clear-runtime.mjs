import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';

export const CLEAR_VERSION = '6.0.0';
export const CLEAR_TERMS = 'https://license.desertant.com/1.2';
export const CLEANUP_SECONDS = 600;

export function clearDirectory() {
  const root = process.env.GOLDFISH_MODEL_DIR || path.join(process.cwd(), '.goldfish', 'narration');
  return path.join(path.resolve(root), 'clear-6.0.0');
}

export function clearConfiguration() {
  if (process.env.NODE_ENV === 'development') return [];
  const missing = [];
  if (!process.env.DAL_API_KEY) missing.push('DAL_API_KEY');
  if (!process.env.DAL_DEVICE_ID_SECRET || process.env.DAL_DEVICE_ID_SECRET.length < 32) missing.push('DAL_DEVICE_ID_SECRET (at least 32 characters)');
  if (!process.env.DAL_APP_ID) missing.push('DAL_APP_ID');
  return missing;
}

export function clearSupported() {
  return (process.platform === 'linux' && ['x64', 'arm64'].includes(process.arch))
    || (process.platform === 'darwin' && process.arch === 'arm64');
}

export async function fileInventory(directory, prefix = '') {
  const files = [];
  for (const entry of await readdir(path.join(directory, prefix), { withFileTypes: true })) {
    const name = path.join(prefix, entry.name);
    if (entry.isDirectory()) files.push(...await fileInventory(directory, name));
    else if (entry.isFile()) {
      const digest = createHash('sha256');
      for await (const chunk of createReadStream(path.join(directory, name))) digest.update(chunk);
      files.push({ name, bytes: (await stat(path.join(directory, name))).size, sha256: digest.digest('hex') });
    } else throw new Error('The Clear installation contains an unsupported file.');
  }
  return files.sort((a, b) => a.name.localeCompare(b.name));
}

export async function directorySize(directory) {
  let bytes = 0;
  try {
    for (const item of await readdir(directory, { withFileTypes: true })) {
      const name = path.join(directory, item.name);
      if (item.isDirectory()) bytes += await directorySize(name);
      else if (item.isFile()) bytes += (await stat(name)).size;
    }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  return bytes;
}

export async function verifyClear(directory = clearDirectory()) {
  try {
    const marker = JSON.parse(await readFile(path.join(directory, 'ready.json'), 'utf8'));
    if (marker.version !== CLEAR_VERSION) return false;
    for (const [name, version] of [['@desert-ant-labs/clear', CLEAR_VERSION], ['@desert-ant-labs/core', CLEAR_VERSION], ['koffi', '2.16.3']]) {
      const installed = JSON.parse(await readFile(path.join(directory, 'node_modules', name, 'package.json'), 'utf8'));
      if (installed.version !== version) return false;
    }
    if (!(await stat(path.join(directory, 'node_modules/@desert-ant-labs/clear/node.js'))).isFile()) return false;
    const files = await fileInventory(path.join(directory, 'weights'));
    return files.length > 0 && JSON.stringify(files) === JSON.stringify(marker.files);
  } catch (error) {
    if (error.code === 'ENOENT' || error instanceof SyntaxError) return false;
    throw error;
  }
}
