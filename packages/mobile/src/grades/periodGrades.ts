import type { ICourseGrade } from '@scholaracle/contracts';

/** The school's code in words: SM1 → "Semester 1", EX2 → "Exam 2", FIN → "Final". */
export function periodGradeLabel(code: string): string {
  const m = /^(SM|EX)(\d)$/i.exec(code);
  if (m) return `${m[1]!.toUpperCase() === 'SM' ? 'Semester' : 'Exam'} ${m[2]}`;
  if (/^FIN/i.test(code)) return 'Final';
  return code;
}

/** "Semester 1 87 · Exam 1 90 · Final 88", or null when the school has posted none. */
export function periodGradesLine(course: Pick<ICourseGrade, 'periodGrades'>): string | null {
  const marks = course.periodGrades ?? [];
  if (marks.length === 0) return null;
  return marks.map((m) => `${periodGradeLabel(m.label)} ${m.value}`).join(' · ');
}
