/**
 * School-day arithmetic for the escalation rule, on a person's own calendar: their
 * `digestSchedule.schoolDays` (Monday to Friday unless they chose others) and their time zone.
 */

const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;
export const DEFAULT_SCHOOL_DAYS: readonly string[] = ['mon', 'tue', 'wed', 'thu', 'fri'];
export const DEFAULT_ESCALATION_TIME_ZONE = 'America/New_York';

export function validZone(zone: unknown): string {
  if (typeof zone !== 'string' || zone === '') return DEFAULT_ESCALATION_TIME_ZONE;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return zone;
  } catch {
    return DEFAULT_ESCALATION_TIME_ZONE;
  }
}

/** The calendar day (`YYYY-MM-DD`) an instant falls on in `zone`. */
export function localYmd(at: Date, zone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(at);
  const part = (type: string): string => parts.find((p) => p.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

/** The weekday key (`mon`...) of a `YYYY-MM-DD` calendar day. */
function dayKeyOfYmd(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number);
  return DAY_KEYS[new Date(Date.UTC(y!, m! - 1, d!)).getUTCDay()]!;
}

function nextYmd(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! + 1)).toISOString().slice(0, 10);
}

/**
 * How many school days lie after `fromYmd` up to and including `toYmd`. An item that first went
 * missing on Friday has had 1 school day on Monday and 2 on Tuesday; a weekend adds none.
 * Zero when `toYmd` is not after `fromYmd`.
 */
export function schoolDaysBetween(
  fromYmd: string,
  toYmd: string,
  schoolDays: readonly string[] = DEFAULT_SCHOOL_DAYS
): number {
  let days = 0;
  let cursor = fromYmd;
  // Bounded: two years of days is far past anything that matters here.
  for (let guard = 0; guard < 800 && cursor < toYmd; guard += 1) {
    cursor = nextYmd(cursor);
    if (schoolDays.includes(dayKeyOfYmd(cursor))) days += 1;
  }
  return days;
}
