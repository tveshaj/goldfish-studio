export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { narrationAvailable } = await import('./server/narration/available');
    if (!narrationAvailable()) return;
    const { startNarrationWorker } = await import('./server/narration/runner');
    startNarrationWorker();
  }
}
