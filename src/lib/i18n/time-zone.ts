/**
 * The business's time zone: the hours on screen and where each day starts,
 * both here and on the server, whose own clock is usually UTC.
 *
 * This is the only place that names it. A zone per account replaces this
 * constant.
 */
export const TIME_ZONE = 'America/Lima';

const clock = new Intl.DateTimeFormat('en-US', {
  timeZone: TIME_ZONE,
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

/** What the clock on the wall says: `YYYY-MM-DDTHH:mm:ss`. */
function wallTime(date: Date): string {
  const part = Object.fromEntries(
    clock.formatToParts(date).map(({ type, value }) => [type, value])
  );
  return `${part.year}-${part.month}-${part.day}T${part.hour}:${part.minute}:${part.second}`;
}

/** Calendar day, `YYYY-MM-DD`. */
export const dayKey = (date: Date): string => wallTime(date).slice(0, 10);

/**
 * The instant of a date and time without a zone, as `<input
 * type="datetime-local">` gives it. Invalid in, invalid out.
 */
export function fromWallTime(value: string): Date {
  const asUtc = Date.parse(`${value}Z`);
  if (Number.isNaN(asUtc)) return new Date(NaN);
  const offset = (at: number) =>
    Date.parse(`${wallTime(new Date(at))}Z`) - Math.floor(at / 1000) * 1000;
  // Twice: the first guess can land on the other side of a clock change.
  return new Date(asUtc - offset(asUtc - offset(asUtc)));
}
