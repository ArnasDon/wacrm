export type Interval = Readonly<{ start: number; end: number }>;

const MINUTE = 60_000;
const MAX_HORIZON = 31 * 24 * 60 * MINUTE;

function validateInterval(interval: Interval) {
  if (
    !Number.isSafeInteger(interval.start) ||
    !Number.isSafeInteger(interval.end) ||
    Math.abs(interval.start) > 8.64e15 ||
    Math.abs(interval.end) > 8.64e15 ||
    interval.start >= interval.end
  ) {
    throw new RangeError('Expected a positive interval in epoch milliseconds');
  }
}

/** One professional, one horizon. All inputs are absolute instants and intervals
 * are half-open [start, end). Resolve local working hours/fuso at the provider
 * boundary before using this function. Each window defines its own slot grid. */
export function availableSlots({
  horizon,
  opening,
  busy,
  durationMinutes,
  stepMinutes = 15,
}: {
  horizon: Interval;
  opening: readonly Interval[];
  busy: readonly Interval[];
  durationMinutes: number;
  stepMinutes?: number;
}): Interval[] {
  validateInterval(horizon);
  if (
    horizon.end - horizon.start > MAX_HORIZON ||
    !Number.isInteger(durationMinutes) ||
    durationMinutes < 1 ||
    durationMinutes > 1440 ||
    !Number.isInteger(stepMinutes) ||
    stepMinutes < 1 ||
    stepMinutes > 1440
  ) {
    throw new RangeError(
      'Unsupported horizon, appointment duration or grid step'
    );
  }

  for (const range of [...opening, ...busy]) validateInterval(range);
  const windows = [...opening].sort((a, b) => a.start - b.start);
  const blockers = [...busy].sort((a, b) => a.start - b.start);
  const result: Interval[] = [];
  const duration = durationMinutes * MINUTE;
  const step = stepMinutes * MINUTE;
  let blocker = 0;
  let priorEnd = -Infinity;
  for (const window of windows) {
    if (window.start < priorEnd)
      throw new RangeError('Opening windows overlap');
    priorEnd = window.end;
    const start = Math.max(window.start, horizon.start);
    const end = Math.min(window.end, horizon.end);
    if (end - start < duration) continue;
    // Snap to the existing grid; moving the query start must not move the grid.
    const remainder =
      ((start % step) - (window.start % step) + 2 * step) % step;
    const first = start + ((step - remainder) % step);
    for (let time = first; time <= end - duration; time += step) {
      while (blocker < blockers.length && blockers[blocker].end <= time)
        blocker++;
      const finish = time + duration;
      if (blocker === blockers.length || blockers[blocker].start >= finish) {
        result.push({ start: time, end: finish });
      }
    }
  }
  return result;
}
