import {
  courseGradeBarWidth,
  courseLetterGrade,
  courseNumericGrade,
  formatCourseGradeAria,
  formatCourseGradePrimary,
  formatCourseGradeSecondary,
  formatCoursePercent,
  isFiniteGrade,
} from './grade-display';

describe('grade display', () => {
  it('treats only finite numbers as a percent', () => {
    expect(isFiniteGrade(92)).toBe(true);
    expect(isFiniteGrade(0)).toBe(true);
    expect(isFiniteGrade(undefined)).toBe(false);
    expect(isFiniteGrade(null)).toBe(false);
    expect(isFiniteGrade(Number.NaN)).toBe(false);
    expect(isFiniteGrade(Number.POSITIVE_INFINITY)).toBe(false);
  });

  it('prefers officialGrade over the legacy grade field', () => {
    expect(courseNumericGrade({ officialGrade: 88, grade: 10 })).toBe(88);
    expect(courseNumericGrade({ grade: 91 })).toBe(91);
    expect(courseNumericGrade({ officialGrade: null, grade: undefined })).toBeNull();
  });

  it('renders a letter with no number, and an em dash when neither exists', () => {
    const letterOnly = { letterGrade: 'A-', officialGrade: null };
    expect(courseLetterGrade(letterOnly)).toBe('A-');
    expect(formatCoursePercent(letterOnly)).toBeNull();
    expect(formatCourseGradePrimary(letterOnly, 'letter')).toBe('A-');
    expect(formatCourseGradePrimary(letterOnly, 'score')).toBe('A-');
    expect(formatCourseGradeSecondary(letterOnly, 'letter')).toBeNull();
    expect(formatCourseGradeAria(letterOnly)).toBe('A-');
    expect(courseGradeBarWidth(letterOnly)).toBe(0);

    const empty = { letterGrade: null, officialGrade: null };
    expect(formatCourseGradePrimary(empty)).toBe('—');
    expect(formatCourseGradeSecondary(empty)).toBeNull();
    expect(formatCourseGradeAria(empty)).toBe('No grade');
    expect(formatCoursePercent(empty)).toBeNull();
  });

  it('never interpolates undefined into a percent string', () => {
    const missing = {};
    expect(formatCoursePercent(missing)).toBeNull();
    expect(formatCourseGradePrimary(missing, 'score')).toBe('—');
    expect(formatCourseGradeAria(missing)).toBe('No grade');
    expect(formatCourseGradeAria({ letterGrade: 'B', grade: undefined })).toBe('B');
    expect(formatCourseGradeAria({ letterGrade: 'B', officialGrade: 87 })).toBe('B (87%)');
  });
});
