export function narrationText(title: string, html: string): string;
export function speechChunks(text: string): string[];
export function phonemeIds(text: string, vocab: Record<string, number>): BigInt64Array;
