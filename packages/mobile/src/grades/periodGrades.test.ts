import { periodGradeLabel, periodGradesLine } from './periodGrades';

describe('periodGrades', () => {
  it('words the school codes', () => {
    expect(periodGradeLabel('SM1')).toBe('Semester 1');
    expect(periodGradeLabel('EX2')).toBe('Exam 2');
    expect(periodGradeLabel('FIN')).toBe('Final');
    expect(periodGradeLabel('XYZ')).toBe('XYZ');
  });

  it('joins the marks into one line, or null when there are none', () => {
    expect(
      periodGradesLine({
        periodGrades: [
          { label: 'SM1', value: '87' },
          { label: 'EX1', value: '90' },
        ],
      })
    ).toBe('Semester 1 87 · Exam 1 90');
    expect(periodGradesLine({})).toBeNull();
    expect(periodGradesLine({ periodGrades: [] })).toBeNull();
  });
});
