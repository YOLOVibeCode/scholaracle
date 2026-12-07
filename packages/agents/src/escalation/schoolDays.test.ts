import { localYmd, schoolDaysBetween } from './schoolDays';

describe('school days between two calendar days', () => {
  it('counts a Friday item as 1 on Monday and 2 on Tuesday: weekends add none', () => {
    expect(schoolDaysBetween('2026-12-04', '2026-12-05')).toBe(0);
    expect(schoolDaysBetween('2026-12-04', '2026-12-06')).toBe(0);
    expect(schoolDaysBetween('2026-12-04', '2026-12-07')).toBe(1);
    expect(schoolDaysBetween('2026-12-04', '2026-12-08')).toBe(2);
  });

  it('counts a Thursday item as 2 on Monday', () => {
    expect(schoolDaysBetween('2026-12-03', '2026-12-07')).toBe(2);
  });

  it('is zero for the same day or an earlier one', () => {
    expect(schoolDaysBetween('2026-12-04', '2026-12-04')).toBe(0);
    expect(schoolDaysBetween('2026-12-08', '2026-12-04')).toBe(0);
  });

  it('follows the days the person chose', () => {
    expect(schoolDaysBetween('2026-12-04', '2026-12-09', ['sun', 'wed'])).toBe(2);
    expect(schoolDaysBetween('2026-12-04', '2026-12-09', ['sat', 'sun', 'wed'])).toBe(3);
  });
});

describe('the calendar day in a time zone', () => {
  it('reads an instant on the day it falls on there', () => {
    const at = new Date('2026-12-04T03:00:00.000Z');
    expect(localYmd(at, 'America/Chicago')).toBe('2026-12-03');
    expect(localYmd(at, 'UTC')).toBe('2026-12-04');
    expect(localYmd(at, 'Pacific/Auckland')).toBe('2026-12-04');
  });
});
