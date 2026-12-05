/**
 * One message per child per sync for missing work.
 *
 * A sync can find many newly missing assignments at once. Each one still gets its own alert
 * row (the in-app list and de-duplication need that), but the people told about them get one
 * message for the child that lists them, not one message per assignment.
 *
 * The notify job's `relatedData` for that message is built here, and the templates (email,
 * push, text) read it back with `readMissingSummary`.
 */

/** The fields of one missing assignment that a message shows. */
export interface IMissingSummaryItem {
  readonly title: string;
  readonly course: string;
  readonly dueAt?: string;
  readonly daysAgo: number;
}

/** At most this many assignments are listed in one message; the rest are counted. */
export const MISSING_SUMMARY_MAX_LISTED = 10;

/** The most item lines kept on the job; the count still covers every item. */
const MAX_KEPT = 25;

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function itemOf(data: Readonly<Record<string, unknown>>): IMissingSummaryItem {
  const daysAgo = typeof data['daysAgo'] === 'number' ? data['daysAgo'] : 0;
  const dueAt = str(data['dueAt']);
  return {
    title: str(data['assignment']) || str(data['title']) || 'an assignment',
    course: str(data['course']) || 'a course',
    ...(dueAt ? { dueAt } : {}),
    daysAgo,
  };
}

/** Distinct course names in first-seen order. */
function coursesOf(items: readonly IMissingSummaryItem[]): string[] {
  const seen: string[] = [];
  for (const item of items) {
    if (!seen.includes(item.course)) seen.push(item.course);
  }
  return seen;
}

/** "Algebra", "Algebra and Biology", "Algebra, Biology and 2 more classes". */
export function describeCourses(courses: readonly string[]): string {
  if (courses.length <= 1) return courses[0] ?? 'a course';
  if (courses.length === 2) return `${courses[0]} and ${courses[1]}`;
  const rest = courses.length - 2;
  return `${courses[0]}, ${courses[1]} and ${rest} more class${rest === 1 ? '' : 'es'}`;
}

/**
 * `relatedData` for the one notify job of a child's newly missing work in this sync.
 *
 * With one item the data is that item's own data, unchanged, so a single missing assignment
 * reads exactly as before. With several, the top-level `title`, `course` and `daysAgo`
 * describe the group (digests and texts that read only those still make sense), and
 * `missingCount` plus `missingItems` carry the list.
 *
 * @param perItem - each newly missing assignment's alert data, oldest first is not required
 */
export function buildMissingSummaryData(
  perItem: readonly Readonly<Record<string, unknown>>[],
  studentName: string
): Record<string, unknown> {
  const first = perItem[0];
  if (first === undefined) {
    throw new Error('buildMissingSummaryData needs at least one item');
  }
  if (perItem.length === 1) {
    return { ...first };
  }
  // Most overdue first: that is the work most worth a parent's question today.
  const items = perItem.map(itemOf).sort((a, b) => b.daysAgo - a.daysAgo);
  const count = items.length;
  const label = `${count} missing assignments`;
  return {
    fingerprint: `missing-summary:${str(first['fingerprint'])}+${count}`,
    studentName,
    title: label,
    assignment: label,
    course: describeCourses(coursesOf(items)),
    daysAgo: items[0]?.daysAgo ?? 0,
    missingCount: count,
    missingItems: items.slice(0, MAX_KEPT),
  };
}

export interface IMissingSummary {
  readonly count: number;
  readonly items: readonly IMissingSummaryItem[];
}

/** The list a summary message carries, or null for a single-assignment message. */
export function readMissingSummary(
  data: Readonly<Record<string, unknown>> | undefined
): IMissingSummary | null {
  if (!data) return null;
  const count = data['missingCount'];
  const raw = data['missingItems'];
  if (typeof count !== 'number' || count < 2 || !Array.isArray(raw)) return null;
  const items = raw
    .filter((r): r is Record<string, unknown> => typeof r === 'object' && r !== null)
    .map(itemOf);
  return { count, items };
}

/**
 * The list as text lines, at most `MISSING_SUMMARY_MAX_LISTED`, then "…and N more."
 * Shared by the parent and student templates so both read the same.
 */
export function missingSummaryLines(summary: IMissingSummary): string[] {
  const shown = summary.items.slice(0, MISSING_SUMMARY_MAX_LISTED);
  const lines = shown.map((item) => {
    const overdue =
      item.daysAgo > 0 ? ` (${item.daysAgo} day${item.daysAgo === 1 ? '' : 's'} overdue)` : '';
    return `• ${item.course}: "${item.title}"${overdue}`;
  });
  const hidden = summary.count - shown.length;
  if (hidden > 0) lines.push(`…and ${hidden} more.`);
  return lines;
}
