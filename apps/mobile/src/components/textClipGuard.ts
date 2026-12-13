import type { TextLayoutLine } from 'react-native';

export type Box = { x: number; y: number; width: number; height: number };
export type Margins = { top: number; right: number; bottom: number; left: number };
const NO_MARGINS: Margins = { top: 0, right: 0, bottom: 0, left: 0 };
export type TextClipKind = 'ink-top' | 'ink-bottom' | 'box' | 'width' | 'parent';
export type TextClip = { kind: TextClipKind; overflow: number };

const TOLERANCE = 1;
const CJK = /[\u2E80-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF\uFF00-\uFFEF]/;
const EMOJI = /\p{Extended_Pictographic}/u;
const DESCENDER = /[gjpqyQ,;()[\]{}|@\u00C7\u00E7]/;

/**
 * Ink extent of one laid-out line around its baseline. iOS line metrics carry the baseline
 * position and the cap height of the line's first font (PingFang for CJK, the emoji font for
 * emoji), not glyph bounds, so extents come from the rendered font size: ideographs sit in
 * an em box from 0.88 above to 0.12 below the baseline, Latin glyphs reach just past the
 * cap height and descenders about 0.21 em below it.
 */
function lineInk(line: TextLayoutLine, fontSize: number) {
  const baseline = line.y + line.ascender;
  if (CJK.test(line.text)) return { top: baseline - fontSize * 0.88, bottom: baseline + fontSize * 0.12 };
  if (EMOJI.test(line.text)) return { top: baseline - fontSize * 0.9, bottom: baseline + fontSize * 0.1 };
  const cap = Math.min(line.capHeight, fontSize * 0.75);
  return { top: baseline - cap * 1.04, bottom: baseline + (DESCENDER.test(line.text) ? fontSize * 0.21 : fontSize * 0.02) };
}

/** Ink rectangle of the text, relative to the text view's own origin. */
function textInk(lines: readonly TextLayoutLine[], fontSize: number): { top: number; bottom: number } | null {
  const visible = lines.filter(line => line.text.trim().length > 0);
  if (visible.length === 0) return null;
  const inks = visible.map(line => lineInk(line, fontSize));
  return { top: Math.min(...inks.map(ink => ink.top)), bottom: Math.max(...inks.map(ink => ink.bottom)) };
}

/**
 * Finds text the user cannot fully read because its own view cuts the ink off, or whose
 * layout box (frame plus its own margins) no longer fits its parent. Intentional crops
 * (scroll viewports, marquee masks, ellipsized `numberOfLines`) are not reported.
 */
export function detectTextClip(input: {
  lines: readonly TextLayoutLine[];
  /** Rendered font size: style size times the effective Dynamic Type multiplier. */
  fontSize: number;
  frame: Box;
  parent: { width: number; height: number } | null;
  margins?: Margins;
  truncates: boolean;
}): TextClip | null {
  const { lines, fontSize, frame, parent, truncates, margins = NO_MARGINS } = input;
  if (frame.width < 1 || frame.height < 1) return null;
  const ink = textInk(lines, fontSize);
  if (!ink) return null;
  if (!truncates) {
    const last = lines[lines.length - 1];
    const contentHeight = last.y + last.height;
    if (contentHeight > frame.height + TOLERANCE) return { kind: 'box', overflow: contentHeight - frame.height };
    const widest = Math.max(...lines.map(line => line.x + line.width));
    if (widest > frame.width + TOLERANCE) return { kind: 'width', overflow: widest - frame.width };
  }
  if (ink.top < -TOLERANCE) return { kind: 'ink-top', overflow: -ink.top };
  if (ink.bottom > frame.height + TOLERANCE) return { kind: 'ink-bottom', overflow: ink.bottom - frame.height };
  if (parent) {
    const overflow = Math.max(
      margins.top - frame.y,
      frame.y + frame.height + margins.bottom - parent.height,
      margins.left - frame.x,
      frame.x + frame.width + margins.right - parent.width,
    );
    if (overflow > TOLERANCE && parent.width > 0 && parent.height > 0) return { kind: 'parent', overflow };
  }
  return null;
}
