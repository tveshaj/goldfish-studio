import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { db } from '@/server/db/client';

type Runner = { timer?: ReturnType<typeof setInterval>; child?: ChildProcess; checking?: boolean };
const globals = globalThis as typeof globalThis & { __goldfishNarrationRunner?: Runner };
const runner = globals.__goldfishNarrationRunner ??= {};

export async function kickNarrationWorker() {
  if (runner.child || runner.checking) return;
  runner.checking = true;
  try {
    const [row] = await db()`select exists(select 1 from narration_jobs where state in ('queued', 'running')) as pending`;
    if (!row.pending) return;
    const child = spawn(process.execPath, [path.join(process.cwd(), 'src/server/narration/worker.mjs')], {
      env: process.env, stdio: ['ignore', 'inherit', 'inherit'],
    });
    runner.child = child;
    child.on('error', (error) => console.error('narration worker failed to start', error));
    child.on('close', (code, signal) => {
      if (code !== 0) console.error('narration worker stopped', { code, signal });
      if (runner.child === child) runner.child = undefined;
    });
  } catch (error) {
    console.error('narration worker could not check for jobs', error);
  } finally { runner.checking = false; }
}

export function startNarrationWorker() {
  if (runner.timer) return;
  runner.timer = setInterval(() => { void kickNarrationWorker(); }, 10_000);
  runner.timer.unref();
  void kickNarrationWorker();
}
