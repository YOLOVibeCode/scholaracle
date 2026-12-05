/**
 * When school work is due, read from the due value a portal gave.
 *
 * Aeries and Skyward give a due date with no time of day, and it is stored that way
 * ("2026-12-04"). Read as an instant that is midnight UTC, which is 6 pm the evening
 * before in Central time: work went overdue, left Today and counted as missing the evening
 * before the day it was due. One rule, for every reader:
 *
 *   A due date with no time means the end of that school day in the family's time zone:
 *   11:59 pm local time on that calendar day.
 *
 * Why 11:59 pm: the portal says only "on this day", so the work is on time all that day,
 * evening homework included. 11:59 pm is what an LMS such as Canvas uses for "due that
 * day", it reads as "11:59 PM" rather than "12:00 AM" the next day, and it stays on the
 * same local calendar day in every zone and across daylight-saving changes, so anything
 * that asks "which day is this due?" gets the portal's day back.
 *
 * A value has no time when it is:
 * - a bare date, "YYYY-MM-DD" (what the Aeries and Skyward transformers store);
 * - "MM/DD/YYYY" (older rows kept the portal's own text);
 * - an instant at exactly midnight UTC from a provider that only ever gives dates
 *   (`DATE_ONLY_DUE_PROVIDERS`): something turned the bare date into an instant on the
 *   way in. From any other provider midnight UTC is a real time (Canvas work can be due
 *   at midnight UTC, which is 6 pm in Chicago), so it is left alone.
 * Anything else that parses is an instant and is used as it is.
 *
 * Read time, not write time: rows already stored are read by the same rule, and a phone
 * running an older scraper keeps working.
 */

/** Providers whose due values are calendar days, never times of day. */
export const DATE_ONLY_DUE_PROVIDERS: readonly string[] = ['aeries', 'skyward'];

/** The local wall-clock time a due date with no time means: 11:59 pm. */
export const DATE_ONLY_DUE_HOUR = 23;
export const DATE_ONLY_DUE_MINUTE = 59;

/** The zone used when none is stored or the stored one is not a zone (as on the User model). */
export const DEFAULT_FAMILY_TIME_ZONE = 'America/New_York';

const DAY_MS = 24 * 60 * 60 * 1000;
const BARE_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const SLASH_DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/;
const UTC_MIDNIGHT = /^(\d{4})-(\d{2})-(\d{2})T00:00(?::00(?:\.0+)?)?(?:Z|[+-]00:?00)$/i;

interface IYmd {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}

/** True for a provider whose due values are calendar days (`DATE_ONLY_DUE_PROVIDERS`). */
export function isDateOnlyDueProvider(provider: unknown): boolean {
  return (
    typeof provider === 'string' && DATE_ONLY_DUE_PROVIDERS.includes(provider.trim().toLowerCase())
  );
}

function pad(value: number, width: number): string {
  return String(value).padStart(width, '0');
}

function ymdKey(ymd: IYmd): string {
  return `${pad(ymd.year, 4)}-${pad(ymd.month, 2)}-${pad(ymd.day, 2)}`;
}

/** The calendar day, or null when the numbers are not one (13th month, 30 February). */
function calendarDay(year: number, month: number, day: number): IYmd | null {
  if (month < 1 || month > 12 || day < 1) return null;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return day <= daysInMonth ? { year, month, day } : null;
}

/**
 * The calendar day a due value names when it has no time of day. Undefined when it is a
 * time or not a date of any kind; null when it has a date-only shape but is not a real day
 * ("2026-02-30", which `Date.parse` would quietly turn into 2 March).
 */
function dateOnlyParts(raw: unknown, provider: unknown): IYmd | null | undefined {
  if (raw instanceof Date) {
    const ms = raw.getTime();
    if (Number.isNaN(ms) || !isDateOnlyDueProvider(provider) || ms % DAY_MS !== 0) {
      return undefined;
    }
    return { year: raw.getUTCFullYear(), month: raw.getUTCMonth() + 1, day: raw.getUTCDate() };
  }
  if (typeof raw !== 'string') return undefined;
  const text = raw.trim();
  const bare = BARE_DATE.exec(text);
  if (bare) return calendarDay(Number(bare[1]), Number(bare[2]), Number(bare[3]));
  const slash = SLASH_DATE.exec(text);
  if (slash) return calendarDay(Number(slash[3]), Number(slash[1]), Number(slash[2]));
  if (isDateOnlyDueProvider(provider)) {
    const midnight = UTC_MIDNIGHT.exec(text);
    if (midnight) return calendarDay(Number(midnight[1]), Number(midnight[2]), Number(midnight[3]));
  }
  return undefined;
}

/**
 * The calendar day ("YYYY-MM-DD") a due value names when it carries no time of day, by
 * the rule at the top of this file. Undefined for a value with a time, or no date at all.
 */
export function dateOnlyDueDay(raw: unknown, provider?: unknown): string | undefined {
  const parts = dateOnlyParts(raw, provider);
  return parts ? ymdKey(parts) : undefined;
}

const WALL_CLOCK_OPTIONS: Intl.DateTimeFormatOptions = {
  hourCycle: 'h23',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: 'numeric',
  minute: 'numeric',
  second: 'numeric',
};

/** One formatter per zone string seen: building one costs far more than using it. */
const formatters = new Map<string, Intl.DateTimeFormat>();

function buildFormatter(timeZone: unknown): Intl.DateTimeFormat | undefined {
  // An absent zone would silently mean the server's own (UTC on Railway).
  if (typeof timeZone !== 'string' || timeZone.trim() === '') return undefined;
  try {
    return new Intl.DateTimeFormat('en-US', { ...WALL_CLOCK_OPTIONS, timeZone });
  } catch {
    return undefined;
  }
}

/** A formatter for `timeZone`, or for the default zone when `timeZone` is not one. */
function wallClockFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timeZone);
  if (formatter === undefined) {
    formatter =
      buildFormatter(timeZone) ??
      buildFormatter(DEFAULT_FAMILY_TIME_ZONE) ??
      new Intl.DateTimeFormat('en-US', { ...WALL_CLOCK_OPTIONS, timeZone: 'UTC' });
    formatters.set(timeZone, formatter);
  }
  return formatter;
}

interface IWallClock extends IYmd {
  readonly hour: number;
  readonly minute: number;
  readonly second: number;
}

function wallClockAt(ms: number, formatter: Intl.DateTimeFormat): IWallClock {
  const parts = formatter.formatToParts(new Date(ms));
  const part = (type: Intl.DateTimeFormatPartTypes): number =>
    Number(parts.find((p) => p.type === type)?.value);
  const hour = part('hour');
  return {
    year: part('year'),
    month: part('month'),
    day: part('day'),
    hour: hour === 24 ? 0 : hour,
    minute: part('minute'),
    second: part('second'),
  };
}

/** How far the zone's wall clock is ahead of UTC at `ms`. */
function zoneOffsetMs(ms: number, formatter: Intl.DateTimeFormat): number {
  const wall = wallClockAt(ms, formatter);
  const wallAsUtc = Date.UTC(
    wall.year,
    wall.month - 1,
    wall.day,
    wall.hour,
    wall.minute,
    wall.second
  );
  return wallAsUtc - Math.floor(ms / 1000) * 1000;
}

/** The instant a wall clock in the zone reads `ymd` `hour`:`minute`. */
function zonedInstant(ymd: IYmd, hour: number, minute: number, timeZone: string): Date {
  const formatter = wallClockFormatter(timeZone);
  const wall = Date.UTC(ymd.year, ymd.month - 1, ymd.day, hour, minute);
  const guess = wall - zoneOffsetMs(wall, formatter);
  // The offset at the guess, not at the wall time read as UTC: they differ when a
  // daylight-saving change falls between the two.
  return new Date(wall - zoneOffsetMs(guess, formatter));
}

/**
 * The instant work is due. A value with no time of day is 11:59 pm on that day in
 * `timeZone` (the family's IANA zone; one that is not a zone reads as America/New_York).
 * A value with a time is that instant. Undefined when there is no due value or it does
 * not parse.
 *
 * `provider` is the row's provider (`slc_assignments.provider`): it decides only whether
 * an instant at exactly midnight UTC is a date with no time.
 */
export function effectiveDueAt(
  raw: unknown,
  timeZone: string,
  provider?: unknown
): Date | undefined {
  const day = dateOnlyParts(raw, provider);
  if (day === null) return undefined;
  if (day !== undefined) {
    return zonedInstant(day, DATE_ONLY_DUE_HOUR, DATE_ONLY_DUE_MINUTE, timeZone);
  }
  if (raw instanceof Date) {
    return Number.isNaN(raw.getTime()) ? undefined : new Date(raw.getTime());
  }
  if (typeof raw !== 'string' || raw.trim() === '') return undefined;
  const ms = Date.parse(raw);
  return Number.isNaN(ms) ? undefined : new Date(ms);
}

/** `effectiveDueAt` as an ISO string, for the wire and for sorting. */
export function effectiveDueIso(
  raw: unknown,
  timeZone: string,
  provider?: unknown
): string | undefined {
  return effectiveDueAt(raw, timeZone, provider)?.toISOString();
}

/** The local calendar day ("YYYY-MM-DD") of an instant in `timeZone`. */
export function localCalendarDay(instant: Date, timeZone: string): string {
  return ymdKey(wallClockAt(instant.getTime(), wallClockFormatter(timeZone)));
}

/**
 * Whole calendar days in `timeZone` from the day of `from` to the day of `to`: 0 on the
 * same local day, 1 the day after, negative when `to` is the earlier day. A day late is
 * a day on the family's calendar, not 24 hours.
 */
export function localCalendarDaysBetween(from: Date, to: Date, timeZone: string): number {
  const formatter = wallClockFormatter(timeZone);
  const a = wallClockAt(from.getTime(), formatter);
  const b = wallClockAt(to.getTime(), formatter);
  return Math.round(
    (Date.UTC(b.year, b.month - 1, b.day) - Date.UTC(a.year, a.month - 1, a.day)) / DAY_MS
  );
}
