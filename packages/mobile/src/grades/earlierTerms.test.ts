import { earlierTermsLine } from './earlierTerms';

const term = (termName: string, percentGrade: number) => ({
  termName,
  percentGrade,
  asOfDate: '2026-12-18',
});

describe('earlierTermsLine', () => {
  it('lists the closed periods, rounded, after the running one', () => {
    expect(
      earlierTermsLine({ termGrades: [term('3RD', 100), term('2ND', 65.4), term('1ST', 71.6)] })
    ).toBe('Earlier: 2ND 65% · 1ST 72%');
  });

  it('is null with one period or none', () => {
    expect(earlierTermsLine({ termGrades: [term('2ND', 65)] })).toBeNull();
    expect(earlierTermsLine({})).toBeNull();
  });
});
