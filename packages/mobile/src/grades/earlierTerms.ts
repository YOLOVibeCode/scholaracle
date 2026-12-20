import type { ICourseGrade } from '@scholaracle/contracts';

/**
 * "Earlier: 2ND 65%" for the grading periods that closed before the one now running
 * (`termGrades` is newest first), or null when the class has only one period.
 */
export function earlierTermsLine(course: Pick<ICourseGrade, 'termGrades'>): string | null {
  const earlier = (course.termGrades ?? []).slice(1);
  if (earlier.length === 0) return null;
  return `Earlier: ${earlier.map((t) => `${t.termName} ${Math.round(t.percentGrade)}%`).join(' · ')}`;
}
