function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/**
 * Returns `next` with every subtree that deep-equals `previous` replaced by the
 * previous reference, and `previous` itself when nothing changed. Plain objects
 * and arrays are compared; any other value is compared by identity.
 */
export function replaceEqualDeep<T>(previous: unknown, next: T): T {
  if (Object.is(previous, next)) return previous as T;
  const arrays = Array.isArray(previous) && Array.isArray(next);
  if (!arrays && !(isPlainObject(previous) && isPlainObject(next))) return next;
  const prev = previous as Record<string, unknown>;
  const incoming = next as Record<string, unknown>;
  const prevKeys = arrays ? null : Object.keys(prev);
  const nextKeys = arrays ? null : Object.keys(incoming);
  const prevSize = arrays ? (previous as unknown[]).length : prevKeys!.length;
  const nextSize = arrays ? (next as unknown[]).length : nextKeys!.length;
  const copy: Record<string, unknown> = arrays ? [] as unknown as Record<string, unknown> : {};
  let equalItems = 0;
  for (let index = 0; index < nextSize; index += 1) {
    const key = arrays ? index : nextKeys![index];
    const value = replaceEqualDeep(prev[key], incoming[key]);
    copy[key] = value;
    if (Object.is(value, prev[key]) && (arrays ? index < prevSize : Object.prototype.hasOwnProperty.call(prev, key))) {
      equalItems += 1;
    }
  }
  return (prevSize === nextSize && equalItems === prevSize ? previous : copy) as T;
}
