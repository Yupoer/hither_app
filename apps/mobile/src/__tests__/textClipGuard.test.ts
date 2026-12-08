import type { TextLayoutLine } from 'react-native';
import { detectTextClip } from '../components/textClipGuard';

function line(text: string, overrides: Partial<TextLayoutLine> = {}): TextLayoutLine {
  return { text, x: 0, y: 0, width: 120, height: 29, ascender: 22, descender: 7, capHeight: 15.6, xHeight: 11.5, ...overrides };
}

const frame = (height: number, width = 200) => ({ x: 0, y: 0, width, height });

describe('detectTextClip', () => {
  it('accepts a title whose line box holds its descenders', () => {
    expect(detectTextClip({ fontSize: 22, lines: [line('QA clip check')], frame: frame(29), parent: null, truncates: true })).toBeNull();
  });

  it('reports descenders cut by a line height equal to the font size', () => {
    const tight = line('QA clip check', { height: 22, ascender: 19, descender: 3 });
    expect(detectTextClip({ fontSize: 22, lines: [tight], frame: frame(22), parent: null, truncates: true }))
      .toEqual({ kind: 'ink-bottom', overflow: expect.any(Number) });
  });

  it('reports a countdown digit whose top is above a short line box', () => {
    const digit = line('6', { height: 56, ascender: 45, descender: 11, capHeight: 49 });
    expect(detectTextClip({ fontSize: 70, lines: [digit], frame: frame(56), parent: null, truncates: true })?.kind).toBe('ink-top');
  });

  it('accepts the same digit once the line box is tall enough', () => {
    const digit = line('6', { height: 91, ascender: 62, descender: 29, capHeight: 49 });
    expect(detectTextClip({ fontSize: 70, lines: [digit], frame: frame(91), parent: null, truncates: true })).toBeNull();
  });

  it('needs more room above the baseline for CJK than for Latin capitals', () => {
    const latin = line('ABC', { ascender: 17, capHeight: 15.6 });
    const cjk = line('台北車站', { ascender: 17, capHeight: 15.6 });
    expect(detectTextClip({ fontSize: 22, lines: [latin], frame: frame(29), parent: null, truncates: true })).toBeNull();
    expect(detectTextClip({ fontSize: 22, lines: [cjk], frame: frame(29), parent: null, truncates: true })?.kind).toBe('ink-top');
  });

  it('reports wrapped lines that no longer fit the text box', () => {
    const lines = [line('Suggest a'), line('place', { y: 29 })];
    expect(detectTextClip({ fontSize: 22, lines, frame: frame(36), parent: null, truncates: false })?.kind).toBe('box');
  });

  it('ignores width cut by an intentional numberOfLines ellipsis', () => {
    const ellipsized = line('台北車站東三門集合…', { width: 240, ascender: 23 });
    expect(detectTextClip({ fontSize: 22, lines: [ellipsized], frame: frame(29), parent: null, truncates: true })).toBeNull();
  });

  it('reports an unbreakable word wider than its box', () => {
    expect(detectTextClip({ fontSize: 22, lines: [line('Supercalifragilistic', { width: 260 })], frame: frame(29), parent: null, truncates: false })?.kind)
      .toBe('width');
  });

  it('reports ink that spills outside a fixed-size parent', () => {
    const weekday = { ...frame(29, 20), y: -8 };
    expect(detectTextClip({ fontSize: 22, lines: [line('三', { width: 16 })], frame: weekday, parent: { width: 46, height: 62 }, truncates: false })?.kind)
      .toBe('parent');
  });

  it('accepts a text view that overhangs its parent through its own negative margins', () => {
    const digit = line('6', { height: 91, ascender: 62, descender: 29, capHeight: 49 });
    const overhanging = { ...frame(91, 40), y: -17.5 };
    const margins = { top: -17.5, bottom: -17.5, left: 0, right: 0 };
    expect(detectTextClip({ fontSize: 70, lines: [digit], frame: overhanging, parent: { width: 120, height: 56 }, margins, truncates: true })).toBeNull();
  });

  it('reports a text pushed past its parent by a sibling that grew', () => {
    const pushed = { ...frame(24, 60), y: 48 };
    expect(detectTextClip({ fontSize: 22, lines: [line('Day 11', { height: 24, ascender: 18 })], frame: pushed, parent: { width: 120, height: 64 }, truncates: true })?.kind)
      .toBe('parent');
  });

  it('ignores empty lines', () => {
    expect(detectTextClip({ fontSize: 22, lines: [line(' ', { height: 2 })], frame: frame(1), parent: null, truncates: false })).toBeNull();
  });
});
