export const MIN_PASSWORD: number;
export const MAX_PASSWORD: number;
export function hashPassword(password: string): string;
export function validatePassword(password: unknown): void;
export function resetAccountPassword(sql: { begin: <T>(fn: (tx: (strings: TemplateStringsArray, ...values: unknown[]) => Promise<unknown[]>) => Promise<T>) => Promise<T> }, password: string): Promise<{ username: string }>;
