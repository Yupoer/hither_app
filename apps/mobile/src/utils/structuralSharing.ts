const hasOwn = Object.prototype.hasOwnProperty;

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
  if (Array.isArray(previous) && Array.isArray(next)) {
    const prevLen = previous.length;
    const nextLen = next.length;
    let copy: unknown[] | null = prevLen === nextLen ? null : new Array(nextLen);
    for (let index = 0; index < nextLen; index += 1) {
      const hasPrev = index < prevLen;
      const prevVal = hasPrev ? previous[index] : undefined;
      const value = replaceEqualDeep(prevVal, next[index]);
      if (copy !== null) {
        copy[index] = value;
      } else if (!Object.is(value, prevVal)) {
        copy = new Array(nextLen);
        for (let j = 0; j < index; j += 1) copy[j] = previous[j];
        copy[index] = value;
      }
    }
    return (copy ?? previous) as T;
  }
  if (!(isPlainObject(previous) && isPlainObject(next))) return next;
  const prev = previous as Record<string, unknown>;
  const incoming = next as Record<string, unknown>;
  let prevCount = 0;
  for (const key in prev) {
    if (hasOwn.call(prev, key)) prevCount += 1;
  }
  let nextCount = 0;
  let copy: Record<string, unknown> | null = null;
  for (const key in incoming) {
    if (!hasOwn.call(incoming, key)) continue;
    nextCount += 1;
    const hasPrev = hasOwn.call(prev, key);
    const prevVal = hasPrev ? prev[key] : undefined;
    const value = replaceEqualDeep(prevVal, incoming[key]);
    if (copy !== null) {
      copy[key] = value;
    } else if (!hasPrev || !Object.is(value, prevVal)) {
      copy = {};
      for (const prevKey in incoming) {
        if (!hasOwn.call(incoming, prevKey)) continue;
        if (prevKey === key) break;
        copy[prevKey] = prev[prevKey];
      }
      copy[key] = value;
    }
  }
  if (copy !== null) return copy as T;
  if (nextCount === prevCount) return previous as T;
  const subset: Record<string, unknown> = {};
  for (const key in incoming) {
    if (hasOwn.call(incoming, key)) subset[key] = prev[key];
  }
  return subset as T;
}
