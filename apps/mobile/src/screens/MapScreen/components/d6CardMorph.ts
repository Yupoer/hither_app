/**
 * The compact itinerary card folds into a round button at its top-right corner. `span` is the pane height at which the
 * card is fully unfolded. While open it rises with the pane toward the target, so a taller target grows the card
 * downward instead of refolding it, and a close starts folding from wherever the pane is.
 */
export type CardMorph = { span: number; open: boolean };

export function nextCardMorph(current: CardMorph, { height, closed, open, target }: {
  height: number;
  closed: number;
  open: boolean;
  target: number;
}): CardMorph {
  'worklet';
  let span: number;
  if (height <= closed + 0.5) span = target;
  else if (open) span = Math.min(target, Math.max(current.span, height));
  else if (current.open) span = Math.max(current.span, height);
  else span = current.span;
  return span === current.span && open === current.open ? current : { span, open };
}

/** Unfold progress from 0 (button) to 1 (card). */
export function cardMorphProgress(height: number, closed: number, span: number) {
  'worklet';
  return Math.min(1, Math.max(0, (height - closed) / Math.max(1, span - closed)));
}

/**
 * Unscaled frame of the folding card. The card scales about its top-right corner, so its height and corner radius
 * converge on a square whose scaled size and radius match the button.
 */
export function cardMorphFrame({ progress, height, span, width, button, radius }: {
  progress: number;
  height: number;
  span: number;
  width: number;
  button: number;
  radius: number;
}) {
  'worklet';
  const clampedProgress = Math.min(1, Math.max(0, progress));
  const scale = button / width + (1 - button / width) * clampedProgress;
  const full = Math.max(height, span);
  const frameHeight = width + (full - width) * clampedProgress;
  const scaledRadius = button / 2 + (radius - button / 2) * clampedProgress;
  return {
    scale,
    height: frameHeight,
    radius: Math.min(scaledRadius / scale, Math.min(width, frameHeight) / 2),
  };
}
