/**
 * One-off animations that CSS alone cannot start (a value changed while the
 * element stayed put). Everything that runs on appearing is in globals.css.
 */
const EASE = 'cubic-bezier(0.2, 0, 0, 1)';

export function play(
  element: Element | null | undefined,
  frames: Keyframe[],
  duration: number,
  /** Moves or scales: not for people who asked for reduced motion. */
  moves = false
) {
  // Absent in jsdom and in some embedded browsers.
  if (typeof element?.animate !== 'function') return;
  if (moves && window.matchMedia('(prefers-reduced-motion: reduce)').matches)
    return;
  element.animate(frames, { duration, easing: EASE });
}
