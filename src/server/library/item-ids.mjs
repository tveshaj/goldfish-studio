export const COUNTERS = 'goldfish-id-counters.json';

export function monthKey(date) {
  if (!(date instanceof Date) || !Number.isFinite(date.getTime()) || date.getUTCFullYear() < 0) throw new Error('Invalid item creation date');
  return (date.getUTCFullYear() % 100).toString(16).toUpperCase().padStart(2, '0') +
    (date.getUTCMonth() + 1).toString(16).toUpperCase();
}

export function parseItemId(id) {
  const match = /^(book|article)-([0-9A-F]{2}[1-9ABC])([a-z]{2,})$/.exec(id);
  if (!match || parseInt(match[2].slice(0, 2), 16) > 99) return null;
  return { type: match[1], month: match[2], suffix: match[3] };
}

export function validCounters(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.entries(value).every(([key, suffix]) =>
      /^[0-9A-F]{2}[1-9ABC]$/.test(key) && parseInt(key.slice(0, 2), 16) <= 99 &&
      typeof suffix === 'string' && /^[a-z]{2,}$/.test(suffix));
}

export function laterSuffix(a, b) {
  return a.length === b.length ? a >= b ? a : b : a.length > b.length ? a : b;
}

export function reserveId(counters, id) {
  const parsed = parseItemId(id);
  if (!parsed) throw new Error('Invalid compact item ID: ' + id);
  const prior = counters[parsed.month];
  counters[parsed.month] = prior ? laterSuffix(prior, parsed.suffix) : parsed.suffix;
}

export function nextItemId(counters, date, type) {
  if (type !== 'book' && type !== 'article') throw new Error('Invalid item type');
  const key = monthKey(date);
  const previous = counters[key];
  let suffix = previous || 'aa';
  if (previous) {
    const chars = previous.split('');
    let i = chars.length - 1;
    while (i >= 0 && chars[i] === 'z') chars[i--] = 'a';
    if (i < 0) chars.unshift('a');
    else chars[i] = String.fromCharCode(chars[i].charCodeAt(0) + 1);
    suffix = chars.join('');
  }
  const id = type + '-' + key + suffix;
  if (id.length > 200) throw new Error('Item ID sequence is exhausted');
  counters[key] = suffix;
  return id;
}
