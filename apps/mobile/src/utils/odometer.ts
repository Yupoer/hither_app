export interface OdometerColumn {
  /** Stable key for React reconciliation (place value from right for pure numbers). */
  key: string;
  /** Ordered characters on the vertical wheel: index 0 = starting char, last = target char. */
  reel: string[];
  /** +1 = roll upward (new digit enters from bottom), -1 = roll downward (new digit enters from top). */
  direction: 1 | -1;
}

const MAX_REEL_STEPS = 4;
const DIGITS_ONLY = /^\d+$/;
const SINGLE_DIGIT = /^\d$/;

function digitReel(fromChar: string, toChar: string, direction: 1 | -1): string[] {
  if (fromChar === toChar) return [toChar];
  if (!SINGLE_DIGIT.test(fromChar) || !SINGLE_DIGIT.test(toChar)) {
    return [fromChar || ' ', toChar];
  }
  const fromDigit = Number(fromChar);
  const toDigit = Number(toChar);
  const steps = direction === 1
    ? (toDigit - fromDigit + 10) % 10
    : (fromDigit - toDigit + 10) % 10;
  if (steps <= MAX_REEL_STEPS) {
    const reel: string[] = [fromChar];
    for (let step = 1; step <= steps; step += 1) {
      reel.push(String((fromDigit + direction * step + 10) % 10));
    }
    return reel;
  }
  const reel: string[] = [fromChar];
  for (let step = 1; step < MAX_REEL_STEPS; step += 1) {
    const offset = Math.round((steps * step) / MAX_REEL_STEPS);
    reel.push(String((fromDigit + direction * offset + 10) % 10));
  }
  reel.push(toChar);
  return reel;
}

/**
 * Builds per-character rolling reels from `from` to `to`.
 * Pure numeric strings align by place value from the right so tens/ones roll in place.
 */
export function buildOdometerColumns(from: string, to: string): OdometerColumn[] {
  if (!to) return [];
  const numericFrom = DIGITS_ONLY.test(from) ? Number(from) : NaN;
  const numericTo = DIGITS_ONLY.test(to) ? Number(to) : NaN;
  const direction: 1 | -1 = Number.isFinite(numericFrom) && Number.isFinite(numericTo) && numericTo < numericFrom
    ? -1
    : 1;

  if (DIGITS_ONLY.test(to) && (from === '' || DIGITS_ONLY.test(from))) {
    const columns: OdometerColumn[] = [];
    for (let index = 0; index < to.length; index += 1) {
      const placeFromRight = to.length - 1 - index;
      const toChar = to[index];
      const fromIndex = from.length - 1 - placeFromRight;
      const fromChar = fromIndex >= 0 ? from[fromIndex] : '';
      columns.push({
        key: `p${placeFromRight}`,
        reel: digitReel(fromChar, toChar, direction),
        direction,
      });
    }
    return columns;
  }

  const sameLength = from.length === to.length;
  return Array.from(to, (toChar, index) => {
    const fromChar = sameLength ? from[index] : '';
    const reel = SINGLE_DIGIT.test(toChar) && SINGLE_DIGIT.test(fromChar)
      ? digitReel(fromChar, toChar, direction)
      : [toChar];
    return { key: `c${index}`, reel, direction };
  });
}
