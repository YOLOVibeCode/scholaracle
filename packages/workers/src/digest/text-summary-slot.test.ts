import { dueTextSummarySlot, textSummaryTimeOf } from './text-summary-slot';

/** Friday 4 Dec 2026, 16:00 in Chicago (UTC-6). */
const FRI_4PM_CHICAGO = new Date('2026-12-04T22:00:00.000Z');
const MINUTE = 60_000;

const chicago = (notifications: Record<string, unknown> = {}): Record<string, unknown> => ({
  timezone: 'America/Chicago',
  preferences: { notifications },
});

describe('when the daily text summary is due', () => {
  it('is due at 16:00 on the person’s own clock on a school day', () => {
    expect(dueTextSummarySlot(chicago(), FRI_4PM_CHICAGO)).toBe('2026-12-04');
    expect(dueTextSummarySlot(chicago(), new Date(FRI_4PM_CHICAGO.getTime() - MINUTE))).toBeNull();
  });

  it('follows the time the person picked', () => {
    const at530 = chicago({ textSummaryTime: '17:30' });
    expect(dueTextSummarySlot(at530, FRI_4PM_CHICAGO)).toBeNull();
    expect(dueTextSummarySlot(at530, new Date(FRI_4PM_CHICAGO.getTime() + 90 * MINUTE))).toBe(
      '2026-12-04'
    );
  });

  it('reads the time zone of the account: 16:00 in Chicago is not 16:00 in New York', () => {
    const newYork = { timezone: 'America/New_York', preferences: { notifications: {} } };
    // 17:00 in New York by then: due since an hour.
    expect(dueTextSummarySlot(newYork, FRI_4PM_CHICAGO)).toBe('2026-12-04');
    const losAngeles = { timezone: 'America/Los_Angeles', preferences: { notifications: {} } };
    // 14:00 in Los Angeles: not yet.
    expect(dueTextSummarySlot(losAngeles, FRI_4PM_CHICAGO)).toBeNull();
  });

  it('is not due on a day that is not a school day', () => {
    const saturday = new Date('2026-12-05T22:00:00.000Z');
    expect(dueTextSummarySlot(chicago(), saturday)).toBeNull();
    const monToThu = chicago({ digestSchedule: { schoolDays: ['mon', 'tue', 'wed', 'thu'] } });
    expect(dueTextSummarySlot(monToThu, FRI_4PM_CHICAGO)).toBeNull();
    const saturdaySchool = chicago({ digestSchedule: { schoolDays: ['sat'] } });
    expect(dueTextSummarySlot(saturdaySchool, saturday)).toBe('2026-12-05');
  });

  it('still names yesterday’s summary the next morning, while it is not too late', () => {
    // 07:00 Saturday in Chicago: Friday's 16:00 summary is 15 hours late.
    const saturday7am = new Date('2026-12-05T13:00:00.000Z');
    expect(dueTextSummarySlot(chicago(), saturday7am)).toBe('2026-12-04');
    // 09:00 Saturday: 17 hours late, and skipped.
    expect(dueTextSummarySlot(chicago(), new Date('2026-12-05T15:00:00.000Z'))).toBeNull();
  });

  it('uses 16:00 and New York for an account that has a broken time or zone', () => {
    expect(textSummaryTimeOf(chicago({ textSummaryTime: '25:61' }))).toBe('16:00');
    expect(textSummaryTimeOf({})).toBe('16:00');
    const broken = { timezone: 'Mars/Olympus', preferences: { notifications: {} } };
    // 17:00 in New York.
    expect(dueTextSummarySlot(broken, FRI_4PM_CHICAGO)).toBe('2026-12-04');
  });
});
