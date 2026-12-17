import { cardMorphFrame, cardMorphProgress, nextCardMorph, type CardMorph } from '../screens/MapScreen/components/d6CardMorph';

const CLOSED = 22;

function replay(start: CardMorph, frames: { height: number; open: boolean; target: number }[]) {
  let morph = start;
  return frames.map(frame => {
    morph = nextCardMorph(morph, { ...frame, closed: CLOSED });
    return cardMorphProgress(frame.height, CLOSED, morph.span);
  });
}

const springTo = (from: number, to: number, steps = 6) =>
  Array.from({ length: steps }, (_, index) => from + (to - from) * (index + 1) / steps);

describe('compact itinerary card morph', () => {
  it('opens from the button to the measured height', () => {
    const progress = replay({ span: 220, open: false }, [
      { height: CLOSED, open: true, target: 220 },
      ...springTo(CLOSED, 220).map(height => ({ height, open: true, target: 220 })),
    ]);
    expect(progress[0]).toBe(0);
    expect(progress.at(-1)).toBe(1);
    expect(progress).toEqual([...progress].sort((a, b) => a - b));
  });

  it('stays unfolded while a taller list grows the open card downward', () => {
    const progress = replay({ span: 220, open: true }, [
      { height: 220, open: true, target: 440 },
      ...springTo(220, 440).map(height => ({ height, open: true, target: 440 })),
    ]);
    expect(progress.every(value => value === 1)).toBe(true);
  });

  it('stays unfolded while a shorter list shrinks the open card', () => {
    const progress = replay({ span: 440, open: true }, [
      { height: 440, open: true, target: 220 },
      ...springTo(440, 220).map(height => ({ height, open: true, target: 220 })),
    ]);
    expect(progress.every(value => value === 1)).toBe(true);
  });

  it('starts folding on the first closing frame, even before the pane reports the close', () => {
    let morph: CardMorph = { span: 220, open: true };
    for (const height of springTo(220, 440)) morph = nextCardMorph(morph, { height, open: true, target: 440, closed: CLOSED });
    const closing = [427, 391, 344, 294, 200, 90, CLOSED];
    const progress = closing.map((height, index) => {
      morph = nextCardMorph(morph, { height, open: index < 3, target: index < 3 ? 440 : 220, closed: CLOSED });
      return cardMorphProgress(height, CLOSED, morph.span);
    });
    expect(progress[0]).toBeLessThan(1);
    expect(progress).toEqual([...progress].sort((a, b) => b - a));
    expect(progress.at(-1)).toBe(0);
  });

  it('folds the card into a circle the size of the button', () => {
    const width = 370;
    const button = 52;
    const folded = cardMorphFrame({ progress: 0, height: CLOSED, span: 440, width, button, radius: 26 });
    expect(folded.height * folded.scale).toBeCloseTo(button);
    expect(width * folded.scale).toBeCloseTo(button);
    expect(folded.radius * folded.scale).toBeCloseTo(button / 2);

    const open = cardMorphFrame({ progress: 1, height: 440, span: 440, width, button, radius: 26 });
    expect(open).toEqual({ scale: 1, height: 440, radius: 26 });

    const radii = [0, 0.25, 0.5, 0.75, 1].map(progress => {
      const frame = cardMorphFrame({ progress, height: CLOSED, span: 440, width, button, radius: 26 });
      return frame.radius / Math.min(width, frame.height);
    });
    expect(radii).toEqual([...radii].sort((a, b) => b - a));
  });

  it('folds a short empty card (span < width) into a true circle without flattening height', () => {
    const width = 370;
    const button = 52;
    const shortSpan = 180;
    const folded = cardMorphFrame({ progress: 0, height: CLOSED, span: shortSpan, width, button, radius: 26 });
    expect(folded.height * folded.scale).toBeCloseTo(button);
    expect(width * folded.scale).toBeCloseTo(button);
    expect(folded.radius * folded.scale).toBeCloseTo(button / 2);

    const open = cardMorphFrame({ progress: 1, height: shortSpan, span: shortSpan, width, button, radius: 26 });
    expect(open).toEqual({ scale: 1, height: shortSpan, radius: 26 });
  });
});
