export const CLEAR_VERSION: string;
export const CLEAR_TERMS: string;
export const CLEANUP_SECONDS: number;
export function clearDirectory(): string;
export function clearConfiguration(): string[];
export function clearSupported(): boolean;
export function fileInventory(directory: string): Promise<{ name: string; bytes: number; sha256: string }[]>;
export function directorySize(directory: string): Promise<number>;
export function verifyClear(directory?: string): Promise<boolean>;
