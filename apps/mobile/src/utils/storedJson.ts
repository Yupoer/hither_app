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
