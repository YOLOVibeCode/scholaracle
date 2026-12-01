/**
 * Course grade labels for the dashboard strip and the child's grades page.
 *
 * The API sends `officialGrade` (number | null) and `letterGrade` (string | null).
 * Older fixtures still set `grade`. A missing number must never become the text
 * "undefined%" or fall through color helpers into red.
 */

export interface IGradeDisplayCourse {
  readonly officialGrade?: number | null;
  readonly grade?: number | null;
  readonly letterGrade?: string | null;
}

export function isFiniteGrade(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** Numeric percent from the portal, or null when the school sent none. */
export function courseNumericGrade(course: IGradeDisplayCourse): number | null {
  if (isFiniteGrade(course.officialGrade)) return course.officialGrade;
  if (isFiniteGrade(course.grade)) return course.grade;
  return null;
}

/** Letter from the portal, or null when none was sent. */
export function courseLetterGrade(course: IGradeDisplayCourse): string | null {
  const letter = course.letterGrade?.trim();
  return letter ? letter : null;
}

/** `"92%"` when a finite percent exists; otherwise omit. */
export function formatCoursePercent(course: IGradeDisplayCourse): string | null {
  const n = courseNumericGrade(course);
  return n == null ? null : `${n}%`;
}

export type GradeDisplayMode = 'letter' | 'score';

/** What the parent sees first: letter by default, percent when they toggle score. */
export function formatCourseGradePrimary(
  course: IGradeDisplayCourse,
  mode: GradeDisplayMode = 'letter'
): string {
  const letter = courseLetterGrade(course);
  const percent = formatCoursePercent(course);
  if (mode === 'letter') return letter ?? percent ?? '—';
  return percent ?? letter ?? '—';
}

/** Secondary label. Null when that piece is missing so we never print "undefined%". */
export function formatCourseGradeSecondary(
  course: IGradeDisplayCourse,
  mode: GradeDisplayMode = 'letter'
): string | null {
  const letter = courseLetterGrade(course);
  const percent = formatCoursePercent(course);
  if (mode === 'letter') return percent;
  return letter;
}

/** Accessible one-line summary. Never includes "undefined%". */
export function formatCourseGradeAria(course: IGradeDisplayCourse): string {
  const letter = courseLetterGrade(course);
  const percent = formatCoursePercent(course);
  if (letter && percent) return `${letter} (${percent})`;
  return letter ?? percent ?? 'No grade';
}

export function courseGradeBarWidth(course: IGradeDisplayCourse): number {
  const n = courseNumericGrade(course);
  if (n == null) return 0;
  return Math.min(100, Math.max(0, n));
}
