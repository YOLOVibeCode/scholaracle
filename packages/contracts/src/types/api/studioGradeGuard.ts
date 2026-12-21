/**
 * The grade guard for the student studio views: Today, This week and the work pack.
 *
 * With Show grades off, no studio view may carry the child's grade. A grade lives in named fields
 * of the school data, and no studio wire type has one of them, so the guard checks two things:
 *
 * 1. No grade-carrying field anywhere in the view, at any depth (GRADE_FIELD_KEYS). One there
 *    means a composer copied a school record into the view.
 * 2. No percent, letter grade or points in the words Scholarmancy writes: the encouragement
 *    line, status, button labels and warnings.
 *
 * Text the school wrote is shown as written and is not scanned: assignment and course titles,
 * instructions, captured pages, file and link names. "Quiz 11/20", "Unit 3 – 85% mastery check"
 * and "2 point review" are titles, not grades, and the child reads the same words on the school
 * portal. Scanning them let one such title fail the child's whole Today, because Today lists
 * every missing assignment.
 */

import { ValidationError } from '../../errors';
import {
  ENCOURAGEMENT_QUOTES,
  type ITodayView,
  type IWeekView,
  type IWorkPackView,
} from './studio';

/**
 * Fields that hold a grade in the school data and the parent APIs:
 * - an assignment (ISlcAssignment, ICourseGradeAssignment, IActionItem): `pointsEarned`,
 *   `percentScore`, `letterGrade`, `rubricScores` (each criterion's `score`)
 * - a grade snapshot or category (ISlcGradeSnapshot, ISlcGradeCategory): `letterGrade`,
 *   `percentGrade`, `percentScore`, `earnedPoints`, `gpa`, `classAverage`
 * - a course grade (ICourseGrade, IActionItem.course): `officialGrade`, `currentGrade`,
 *   `gradeBreakdown`, `totalPointsEarned`
 * Points possible is what an assignment is worth, not how the child did, and is not listed.
 */
export const GRADE_FIELD_KEYS = [
  'pointsEarned',
  'earnedPoints',
  'totalPointsEarned',
  'percentScore',
  'percentGrade',
  'letterGrade',
  'officialGrade',
  'currentGrade',
  'gradeBreakdown',
  'rubricScores',
  'score',
  'gpa',
  'classAverage',
  'termGrades',
  'periodGrades',
] as const;

const GRADE_FIELDS: ReadonlySet<string> = new Set(GRADE_FIELD_KEYS);

const PERCENT_TOKEN = /\d+\s*%/;
const LETTER_TOKEN = /\b[ABCDF][+-](?!\w)/;
const POINTS_TOKEN = /\b\d+\s*\/\s*\d+\b|\bpoints?\b/i;

/** Where the first grade-carrying field with a value sits in `value`; null when none does. */
function gradeFieldPath(value: unknown, path: string): string | null {
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      const found = gradeFieldPath(value[i], `${path}[${i}]`);
      if (found !== null) return found;
    }
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  for (const [key, child] of Object.entries(value)) {
    if (GRADE_FIELDS.has(key) && child !== undefined && child !== null) return `${path}.${key}`;
    const found = gradeFieldPath(child, `${path}.${key}`);
    if (found !== null) return found;
  }
  return null;
}

/** Scholarmancy's words in an encouragement line, without the school title it may quote. */
function ownWords(encouragement: string): string {
  for (const { before, after } of Object.values(ENCOURAGEMENT_QUOTES)) {
    const quotesTitle =
      encouragement.length > before.length + after.length &&
      encouragement.startsWith(before) &&
      encouragement.endsWith(after);
    if (quotesTitle) return `${before}${after}`;
  }
  return encouragement;
}

type OwnCopy = readonly (readonly [label: string, text: string])[];

/** Every piece of text in the view that Scholarmancy wrote, with where it sits. */
function ownCopy(view: ITodayView | IWorkPackView | IWeekView): OwnCopy {
  if ('owed' in view) {
    const items = [...view.owed, ...view.days.flatMap((day) => day.items)];
    return [
      ['encouragement', ownWords(view.encouragement)],
      ...items.flatMap((item): OwnCopy => [
        ['humanStatus', item.humanStatus],
        ['primaryCtaLabel', item.primaryCtaLabel],
        ...(item.warning !== undefined ? ([['warning', item.warning]] as const) : []),
      ]),
    ];
  }
  if ('encouragement' in view) {
    const steps = view.next !== null ? [view.next, ...view.alsoToday] : view.alsoToday;
    return [
      ['encouragement', ownWords(view.encouragement)],
      ...steps.map((step) => ['primaryCtaLabel', step.primaryCtaLabel] as const),
    ];
  }
  return [['humanStatus', view.humanStatus]];
}

function scanOwnCopy(label: string, text: string): void {
  if (PERCENT_TOKEN.test(text)) {
    throw new ValidationError(`Grade leak: ${label} contains a percent while showGrades is false`);
  }
  if (LETTER_TOKEN.test(text)) {
    throw new ValidationError(
      `Grade leak: ${label} contains a letter grade while showGrades is false`
    );
  }
  if (POINTS_TOKEN.test(text)) {
    throw new ValidationError(`Grade leak: ${label} contains points while showGrades is false`);
  }
}

/**
 * When `showGrades` is false, throw if the view carries a grade: a grade-carrying field anywhere
 * in it, or a percent, letter grade or points in the words Scholarmancy wrote. School-written
 * titles and instructions are not grades and never fail the view.
 */
export function assertNoGradeLeak(
  view: ITodayView | IWorkPackView | IWeekView,
  showGrades: boolean
): void {
  if (showGrades) return;
  const field = gradeFieldPath(view, 'view');
  if (field !== null) {
    throw new ValidationError(`Grade leak: ${field} carries a grade while showGrades is false`);
  }
  for (const [label, text] of ownCopy(view)) {
    scanOwnCopy(label, text);
  }
}
