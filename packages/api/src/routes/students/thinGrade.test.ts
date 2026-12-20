import { isThinGrade, MIN_GRADED_FOR_LOW_GRADE_ALERT } from './thinGrade';

describe('isThinGrade', () => {
  const start = '2027-01-05';

  it('holds back a low grade built on fewer than the minimum scores in the running period', () => {
    expect(isThinGrade(start, ['2027-01-07', '2026-12-01', '2026-11-20'])).toBe(true);
  });

  it('does not hold back once enough work in the running period is graded', () => {
    const due = Array.from(
      { length: MIN_GRADED_FOR_LOW_GRADE_ALERT },
      () => '2027-01-20T17:00:00Z'
    );
    expect(isThinGrade(start, due)).toBe(false);
  });

  it('never holds back a grade that names no period', () => {
    expect(isThinGrade(undefined, [])).toBe(false);
  });
});
