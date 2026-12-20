/** Graded scores a grading period needs before a low grade in it is called a warning. */
export const MIN_GRADED_FOR_LOW_GRADE_ALERT = 3;

/**
 * True when a low grade rests on too little work to warn about. Only applies to a grade that
 * names its grading period (`termStart`): a class's first one or two scores in a new period say
 * little (one quiz can make a 100 or a 40). Grades with no period are never held back.
 */
export function isThinGrade(
  termStart: string | undefined,
  gradedDueDates: readonly (string | undefined)[]
): boolean {
  if (termStart === undefined) return false;
  const inPeriod = gradedDueDates.filter(
    (due) => due !== undefined && due.slice(0, 10) >= termStart
  ).length;
  return inPeriod < MIN_GRADED_FOR_LOW_GRADE_ALERT;
}
