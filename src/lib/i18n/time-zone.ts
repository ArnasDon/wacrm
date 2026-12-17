/**
 * The business's time zone: the hours on screen and where each day starts.
 *
 * This is the only place that knows it. In the browser it is the account's
 * (`accounts.timezone`), set by AuthProvider; a tab shows one account at a
 * time. The server attends every account at once, so there it stays at the
 * default and whoever needs an account's zone passes it, or asks the database.
 */
export const DEFAULT_TIME_ZONE = 'America/Lima';

let current = DEFAULT_TIME_ZONE;

/** The zone of the account on screen. */
export const timeZone = (): string => current;

/** A zone this browser or server can format with. */
export function isTimeZone(value: unknown): value is string {
  if (typeof value !== 'string' || !value) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/** Null or an unknown zone goes back to the default. Browser only. */
export function setTimeZone(value: string | null | undefined) {
  if (typeof window === 'undefined') return;
  current = isTimeZone(value) ? value : DEFAULT_TIME_ZONE;
}

const clocks = new Map<string, Intl.DateTimeFormat>();
function clock(zone: string) {
  let format = clocks.get(zone);
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    clocks.set(zone, format);
  }
  return format;
}

/** What the clock on the wall says: `YYYY-MM-DDTHH:mm:ss`. */
function wallTime(date: Date, zone: string): string {
  const part = Object.fromEntries(
    clock(zone)
      .formatToParts(date)
      .map(({ type, value }) => [type, value])
  );
  return `${part.year}-${part.month}-${part.day}T${part.hour}:${part.minute}:${part.second}`;
}

/** Calendar day, `YYYY-MM-DD`. */
export const dayKey = (date: Date, zone = current): string => wallTime(date, zone).slice(0, 10);

/**
 * The instant of a date and time without a zone, as `<input
 * type="datetime-local">` gives it. Invalid in, invalid out.
 */
export function fromWallTime(value: string, zone = current): Date {
  const asUtc = Date.parse(`${value}Z`);
  if (Number.isNaN(asUtc)) return new Date(NaN);
  const offset = (at: number) =>
    Date.parse(`${wallTime(new Date(at), zone)}Z`) - Math.floor(at / 1000) * 1000;
  // Twice: the first guess can land on the other side of a clock change.
  return new Date(asUtc - offset(asUtc - offset(asUtc)));
}
