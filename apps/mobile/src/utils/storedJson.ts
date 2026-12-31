import type { Json } from '../types/database.types';

export function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function toJsonValue(value: unknown): Json {
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean'
  ) {
    return value;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (Array.isArray(value)) {
    return value.map((item) => toJsonValue(item));
  }
  if (typeof value === 'object') {
    const out: { [key: string]: Json | undefined } = {};
    for (const [key, entry] of Object.entries(value)) {
      if (entry !== undefined) out[key] = toJsonValue(entry);
    }
    return out;
  }
  return null;
}

export function toJsonRecord(value: unknown): { [key: string]: Json | undefined } | null {
  if (!isPlainRecord(value)) return null;
  const out: { [key: string]: Json | undefined } = {};
  for (const [key, entry] of Object.entries(value)) {
    if (entry !== undefined) out[key] = toJsonValue(entry);
  }
  return out;
}

/**
 * Parses JSON this app wrote to local storage. Corrupt text returns undefined (never a JSON value), so the caller
 * discards that entry instead of throwing on every later read.
 */
export function parseStoredJson(raw: string): unknown {
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return undefined;
  }
}

export function parseStoredJsonWith<T>(
  raw: string | null | undefined,
  validate: (value: unknown) => T | null,
): T | null {
  if (!raw) return null;
  const parsed = parseStoredJson(raw);
  if (parsed === undefined) return null;
  return validate(parsed);
}

/** Converts stored rows in order, deleting each row `convert` rejects so one corrupt entry cannot block later reads. */
export async function keepReadableRows<Row extends { id: string }, Value>(
  rows: readonly Row[],
  convert: (row: Row) => Value | null,
  discard: (id: string) => Promise<unknown>,
): Promise<Value[]> {
  const values: Value[] = [];
  for (const row of rows) {
    const value = convert(row);
    if (value === null) await discard(row.id);
    else values.push(value);
  }
  return values;
}
