export const COUNTERS: string;
export type ItemCounters = Record<string, string>;
export function monthKey(date: Date): string;
export function parseItemId(id: string): { type: string; month: string; suffix: string } | null;
export function validCounters(value: unknown): value is ItemCounters;
export function laterSuffix(a: string, b: string): string;
export function reserveId(counters: ItemCounters, id: string): void;
export function nextItemId(counters: ItemCounters, date: Date, type: 'book' | 'article'): string;
