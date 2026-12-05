import {
  DATE_ONLY_DUE_PROVIDERS,
  dateOnlyDueDay,
  effectiveDueAt,
  effectiveDueIso,
  isDateOnlyDueProvider,
  localCalendarDay,
  localCalendarDaysBetween,
} from './dueDate';

const CHICAGO = 'America/Chicago';

/** Friday 4 December 2026, 7 pm in Chicago (CST, UTC-6). */
const SEVEN_PM_DUE_DAY = new Date('2026-12-05T01:00:00.000Z');
/** Saturday 5 December 2026, 00:30 in Chicago. */
const HALF_PAST_MIDNIGHT_NEXT_DAY = new Date('2026-12-05T06:30:00.000Z');

describe('effectiveDueAt', () => {
  describe('a due date with no time', () => {
    it('is 11:59 pm that day in the family zone, not midnight UTC', () => {
      expect(effectiveDueIso('2026-12-04', CHICAGO)).toBe('2026-12-05T05:59:00.000Z');
      expect(effectiveDueIso('2026-12-04', 'America/New_York')).toBe('2026-12-05T04:59:00.000Z');
      expect(effectiveDueIso('2026-12-04', 'America/Los_Angeles')).toBe('2026-12-05T07:59:00.000Z');
    });

    it('is not past due at 7 pm on the day, and is at 00:30 the next day', () => {
      const due = effectiveDueAt('2026-12-04', CHICAGO, 'skyward');

      expect(due).toBeDefined();
      expect(due!.getTime()).toBeGreaterThan(SEVEN_PM_DUE_DAY.getTime());
      expect(due!.getTime()).toBeLessThan(HALF_PAST_MIDNIGHT_NEXT_DAY.getTime());
      // What the old read did: midnight UTC, 6 pm the evening before.
      expect(new Date('2026-12-04').getTime()).toBeLessThan(SEVEN_PM_DUE_DAY.getTime());
    });

    it('works in zones ahead of UTC, including half-hour and +14 zones', () => {
      expect(effectiveDueIso('2026-12-04', 'Asia/Kolkata')).toBe('2026-12-04T18:29:00.000Z');
      expect(effectiveDueIso('2026-12-04', 'Australia/Sydney')).toBe('2026-12-04T12:59:00.000Z');
      expect(effectiveDueIso('2026-12-04', 'Pacific/Kiritimati')).toBe('2026-12-04T09:59:00.000Z');
      expect(effectiveDueIso('2026-12-04', 'UTC')).toBe('2026-12-04T23:59:00.000Z');
    });

    it('stays 11:59 pm local on both sides of the spring daylight-saving change', () => {
      // Clocks go forward at 2 am on Sunday 8 March 2026 in Chicago (CST -6 to CDT -5).
      expect(effectiveDueIso('2026-03-07', CHICAGO)).toBe('2026-03-08T05:59:00.000Z');
      expect(effectiveDueIso('2026-03-08', CHICAGO)).toBe('2026-03-09T04:59:00.000Z');
    });

    it('stays 11:59 pm local on both sides of the autumn daylight-saving change', () => {
      // Clocks go back at 2 am on Sunday 1 November 2026 in Chicago (CDT -5 to CST -6).
      expect(effectiveDueIso('2026-10-31', CHICAGO)).toBe('2026-11-01T04:59:00.000Z');
      expect(effectiveDueIso('2026-11-01', CHICAGO)).toBe('2026-11-02T05:59:00.000Z');
      // Southern hemisphere: Sydney goes forward on Sunday 4 October 2026 (+10 to +11).
      expect(effectiveDueIso('2026-10-03', 'Australia/Sydney')).toBe('2026-10-03T13:59:00.000Z');
      expect(effectiveDueIso('2026-10-04', 'Australia/Sydney')).toBe('2026-10-04T12:59:00.000Z');
    });

    it('reads MM/DD/YYYY, as older rows kept it, the same as YYYY-MM-DD', () => {
      expect(effectiveDueIso('12/04/2026', CHICAGO)).toBe('2026-12-05T05:59:00.000Z');
      expect(effectiveDueIso('1/5/2026', CHICAGO)).toBe('2026-01-06T05:59:00.000Z');
      expect(effectiveDueIso(' 2026-12-04 ', CHICAGO)).toBe('2026-12-05T05:59:00.000Z');
    });

    it.each([
      '2026-12-04T00:00:00.000Z',
      '2026-12-04T00:00:00Z',
      '2026-12-04T00:00Z',
      '2026-12-04T00:00:00+00:00',
      '2026-12-04T00:00:00.000+0000',
    ])('reads %s from a date-only provider as the date it was made from', (raw) => {
      expect(effectiveDueIso(raw, CHICAGO, 'skyward')).toBe('2026-12-05T05:59:00.000Z');
      expect(effectiveDueIso(raw, CHICAGO, 'aeries')).toBe('2026-12-05T05:59:00.000Z');
      expect(effectiveDueIso(raw, CHICAGO, ' Skyward ')).toBe('2026-12-05T05:59:00.000Z');
    });

    it('reads a stored Date at midnight UTC from a date-only provider as that date', () => {
      const stored = new Date('2026-12-04T00:00:00.000Z');

      expect(effectiveDueIso(stored, CHICAGO, 'aeries')).toBe('2026-12-05T05:59:00.000Z');
    });
  });

  describe('a due value with a time', () => {
    it('is left as it is, whatever the provider', () => {
      expect(effectiveDueIso('2026-12-04T17:00:00.000Z', CHICAGO, 'skyward')).toBe(
        '2026-12-04T17:00:00.000Z'
      );
      expect(effectiveDueIso('2026-12-04T23:59:00-06:00', CHICAGO, 'canvas')).toBe(
        '2026-12-05T05:59:00.000Z'
      );
      expect(effectiveDueIso(new Date('2026-12-04T17:00:00.000Z'), CHICAGO, 'aeries')).toBe(
        '2026-12-04T17:00:00.000Z'
      );
    });

    it('keeps midnight UTC from an LMS: there it is a real time (6 pm in Chicago)', () => {
      expect(effectiveDueIso('2026-12-04T00:00:00.000Z', CHICAGO, 'canvas')).toBe(
        '2026-12-04T00:00:00.000Z'
      );
      expect(effectiveDueIso('2026-12-04T00:00:00.000Z', CHICAGO, 'google_classroom')).toBe(
        '2026-12-04T00:00:00.000Z'
      );
      expect(effectiveDueIso('2026-12-04T00:00:00.000Z', CHICAGO)).toBe('2026-12-04T00:00:00.000Z');
      expect(effectiveDueIso(new Date('2026-12-04T00:00:00.000Z'), CHICAGO, 'canvas')).toBe(
        '2026-12-04T00:00:00.000Z'
      );
    });

    it('returns a copy of a stored Date, never the same object', () => {
      const stored = new Date('2026-12-04T17:00:00.000Z');

      expect(effectiveDueAt(stored, CHICAGO)).not.toBe(stored);
    });
  });

  describe('no due value', () => {
    it.each([
      ['nothing', undefined],
      ['null', null],
      ['an empty string', ''],
      ['blanks', '   '],
      ['words', 'next week'],
      ['a number', 20261204],
      ['an invalid Date', new Date('nope')],
      ['30 February', '2026-02-30'],
      ['a 13th month', '2026-13-01'],
      ['day 32 written with slashes', '12/32/2026'],
      ['month 13 written with slashes', '13/01/2026'],
    ])('is undefined for %s', (_label, raw) => {
      expect(effectiveDueAt(raw, CHICAGO, 'skyward')).toBeUndefined();
    });
  });

  describe('the family zone', () => {
    it('reads a zone that is not one, or none, as America/New_York', () => {
      expect(effectiveDueIso('2026-12-04', 'Not/AZone')).toBe('2026-12-05T04:59:00.000Z');
      expect(effectiveDueIso('2026-12-04', '')).toBe('2026-12-05T04:59:00.000Z');
      expect(effectiveDueIso('2026-12-04', undefined as unknown as string)).toBe(
        '2026-12-05T04:59:00.000Z'
      );
    });
  });
});

describe('dateOnlyDueDay', () => {
  it('names the calendar day of a value with no time', () => {
    expect(dateOnlyDueDay('2026-12-04')).toBe('2026-12-04');
    expect(dateOnlyDueDay('12/04/2026')).toBe('2026-12-04');
    expect(dateOnlyDueDay('2026-12-04T00:00:00.000Z', 'skyward')).toBe('2026-12-04');
  });

  it('is undefined for a value with a time', () => {
    expect(dateOnlyDueDay('2026-12-04T00:00:00.000Z')).toBeUndefined();
    expect(dateOnlyDueDay('2026-12-04T00:00:00.000Z', 'canvas')).toBeUndefined();
    expect(dateOnlyDueDay('2026-12-04T17:00:00.000Z', 'skyward')).toBeUndefined();
    expect(dateOnlyDueDay(new Date('2026-12-04T00:00:00.000Z'))).toBeUndefined();
    expect(dateOnlyDueDay('2026-02-30')).toBeUndefined();
    expect(dateOnlyDueDay(undefined)).toBeUndefined();
  });
});

describe('isDateOnlyDueProvider', () => {
  it('is true for the portals that give dates only', () => {
    expect(DATE_ONLY_DUE_PROVIDERS).toEqual(['aeries', 'skyward']);
    expect(isDateOnlyDueProvider('aeries')).toBe(true);
    expect(isDateOnlyDueProvider('SKYWARD')).toBe(true);
    expect(isDateOnlyDueProvider('canvas')).toBe(false);
    expect(isDateOnlyDueProvider(undefined)).toBe(false);
    expect(isDateOnlyDueProvider(7)).toBe(false);
  });
});

describe('localCalendarDay', () => {
  it('is the day on the family wall calendar, not the UTC day', () => {
    expect(localCalendarDay(new Date('2026-12-05T05:59:00.000Z'), CHICAGO)).toBe('2026-12-04');
    expect(localCalendarDay(new Date('2026-12-05T05:59:00.000Z'), 'UTC')).toBe('2026-12-05');
  });
});

describe('localCalendarDaysBetween', () => {
  const due = effectiveDueAt('2026-12-04', CHICAGO)!;

  it('counts days late on the family calendar', () => {
    expect(localCalendarDaysBetween(due, SEVEN_PM_DUE_DAY, CHICAGO)).toBe(0);
    expect(localCalendarDaysBetween(due, HALF_PAST_MIDNIGHT_NEXT_DAY, CHICAGO)).toBe(1);
    expect(localCalendarDaysBetween(due, new Date('2026-12-07T15:00:00.000Z'), CHICAGO)).toBe(3);
    expect(localCalendarDaysBetween(due, new Date('2026-12-03T15:00:00.000Z'), CHICAGO)).toBe(-1);
  });

  it('counts a day across a daylight-saving change as one day', () => {
    const before = effectiveDueAt('2026-03-07', CHICAGO)!;
    const after = effectiveDueAt('2026-03-08', CHICAGO)!;

    expect(localCalendarDaysBetween(before, after, CHICAGO)).toBe(1);
    expect(after.getTime() - before.getTime()).toBe(23 * 60 * 60 * 1000);
  });
});
