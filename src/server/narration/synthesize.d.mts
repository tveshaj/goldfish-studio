export function synthesize(
  directory: string,
  text: string,
  onChunk: (pcm: Buffer, progress: number) => Promise<void>,
  signal?: AbortSignal,
): Promise<void>;
