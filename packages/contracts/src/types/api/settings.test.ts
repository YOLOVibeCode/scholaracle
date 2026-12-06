import { TEXT_SUMMARY_DEFAULT_TIME, isClockTime } from './settings';

describe('the text summary time', () => {
  it('is 16:00 unless the person picks another', () => {
    expect(TEXT_SUMMARY_DEFAULT_TIME).toBe('16:00');
    expect(isClockTime(TEXT_SUMMARY_DEFAULT_TIME)).toBe(true);
  });

  it.each(['00:00', '07:05', '16:00', '23:59'])('takes %s', (time) => {
    expect(isClockTime(time)).toBe(true);
  });

  it.each(['24:00', '16:60', '7:05', '4pm', '', ' 16:00', 1600, null])('refuses %p', (time) => {
    expect(isClockTime(time)).toBe(false);
  });
});
