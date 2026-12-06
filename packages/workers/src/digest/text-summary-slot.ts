/**
 * When a person's daily text summary is due: once per school day (their `schoolDays`,
 * Monday to Friday unless they chose others) at their "Text summary time" (16:00 unless they
 * chose another), on their own clock (`timezone`).
 */

import { TEXT_SUMMARY_DEFAULT_TIME, isClockTime } from '@scholaracle/contracts';
import { userLocalDateYmd, userLocalDayKey, userLocalHhmm } from './timezone-utils';

const DEFAULT_TIMEZONE = 'America/New_York';
const DEFAULT_SCHOOL_DAYS: readonly string[] = ['mon', 'tue', 'wed', 'thu', 'fri'];
const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;
const MINUTES_PER_DAY = 24 * 60;

/**
 * How late a day's summary may still go out. Quiet hours can hold it overnight (a 21:30
 * summary inside 21:00 to 07:00 goes at 07:00); after this, the day is skipped, so a worker
 * that was down does not send yesterday's counts as today's.
 */
export const TEXT_SUMMARY_MAX_LATE_MINUTES = 16 * 60;

/** What is read from an account to know when its summary is due. */
export interface ITextSummaryScheduleAccount {
  readonly timezone?: string;
  readonly preferences?: {
    readonly notifications?: {
      readonly textSummaryTime?: string;
      readonly digestSchedule?: { readonly schoolDays?: readonly string[] };
    };
  };
}

function validTimeZone(zone: unknown): string {
  if (typeof zone !== 'string' || zone === '') return DEFAULT_TIMEZONE;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return zone;
  } catch {
    return DEFAULT_TIMEZONE;
  }
}

function minutesOf(hhmm: string): number {
  const [h, m] = hhmm.split(':');
  return Number(h) * 60 + Number(m);
}

function previousDay(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! - 1)).toISOString().slice(0, 10);
}

/** The account's summary time (HH:mm), or the default when it has none or a broken one. */
export function textSummaryTimeOf(account: ITextSummaryScheduleAccount): string {
  const saved = account.preferences?.notifications?.textSummaryTime;
  return isClockTime(saved) ? saved : TEXT_SUMMARY_DEFAULT_TIME;
}

/**
 * The school day (`YYYY-MM-DD`, the person's calendar) whose summary is due at `now`, or
 * null when none is: today's once its time has come, else yesterday's while it is less than
 * TEXT_SUMMARY_MAX_LATE_MINUTES late. Whether it was already dealt with is the caller's to
 * check.
 */
export function dueTextSummarySlot(account: ITextSummaryScheduleAccount, now: Date): string | null {
  const zone = validTimeZone(account.timezone);
  const saved = account.preferences?.notifications?.digestSchedule?.schoolDays;
  const schoolDays = Array.isArray(saved) ? saved : DEFAULT_SCHOOL_DAYS;
  const at = minutesOf(textSummaryTimeOf(account));
  const nowMinutes = minutesOf(userLocalHhmm(now, zone));
  const today = userLocalDayKey(now, zone);
  const todayYmd = userLocalDateYmd(now, zone);

  if (schoolDays.includes(today) && nowMinutes >= at) {
    return nowMinutes - at <= TEXT_SUMMARY_MAX_LATE_MINUTES ? todayYmd : null;
  }
  const yesterday = DAY_KEYS[(DAY_KEYS.indexOf(today as (typeof DAY_KEYS)[number]) + 6) % 7]!;
  const lateBy = MINUTES_PER_DAY - at + nowMinutes;
  if (schoolDays.includes(yesterday) && lateBy <= TEXT_SUMMARY_MAX_LATE_MINUTES) {
    return previousDay(todayYmd);
  }
  return null;
}
