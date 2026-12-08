/**
 * What is missing for a child right now: the one rule the parent's action board ("Needs
 * attention") and the texted summaries share, so a text never counts differently from the
 * board its link opens.
 *
 * Work counts as missing when its portal says `missing`, unless its term has ended or it is
 * Skyward work from a past term (`isPastTermSkywardWork`), after Skyward's double rows are
 * collapsed (`collapseSkywardMissingRows`). Due dates follow the shared rule (`effectiveDueAt`):
 * a date with no time of day is due at the end of that day in the family's zone.
 */

import type { Db } from 'mongodb';
import { effectiveDueAt, localCalendarDaysBetween } from '@scholaracle/contracts';
import { getCurrentSemesterStart } from './getCurrentSemesterStart';
import {
  collapseSkywardMissingRows,
  isPastTermSkywardWork,
  skywardHideReasons,
  slcAssignmentRowKey,
  type SkywardHideReason,
} from './skywardMissingRows';

/** What decides whether work marked missing still counts. */
export interface IMissingWorkContext {
  /** A term's external id → its end date (`YYYY-MM-DD`). */
  readonly termEndDates: ReadonlyMap<string, string>;
  /** `getCurrentSemesterStart` of the account the rows are kept under; unset: no cutoff. */
  readonly semesterStartYmd?: string;
  readonly now: Date;
}

/** The fields of one assignment the rule reads. */
export interface IMissingWorkCandidate {
  readonly assignmentExternalId: string;
  /** The due value as stored (not yet read by the due-date rule). */
  readonly dueAt?: unknown;
  readonly termExternalId?: string;
}

/**
 * Whether work its portal marks missing still counts as missing: not once its term has
 * ended, and not Skyward work from before the current semester. The caller has checked the
 * status.
 */
export function stillCountsAsMissing(
  work: IMissingWorkCandidate,
  context: IMissingWorkContext
): boolean {
  if (work.termExternalId) {
    const endDate = context.termEndDates.get(work.termExternalId);
    const todayYmd = context.now.toISOString().slice(0, 10);
    if (endDate && endDate < todayYmd) return false;
  }
  if (
    context.semesterStartYmd !== undefined &&
    isPastTermSkywardWork(work.assignmentExternalId, work.dueAt, context.semesterStartYmd)
  ) {
    return false;
  }
  return true;
}

/** One piece of work that is missing now. */
export interface ICurrentMissingWork {
  readonly assignmentExternalId: string;
  readonly courseExternalId: string;
  readonly title: string;
  /** The course's name, or its id when the course is not known. */
  readonly course: string;
  /** The due value as stored, for matching it to the alert raised about it. */
  readonly rawDueAt?: string;
  /** When it was due, by the shared rule. */
  readonly dueAt?: Date;
  /** Whole days late on the family's calendar (0 on the day it was due). */
  readonly daysAgo?: number;
}

export interface ILoadMissingWorkInput {
  /** The child's rows in the owner's slc_* partition (`slcQueryForChild`). */
  readonly filter: Readonly<Record<string, unknown>>;
  /** The account the rows are kept under (the owner's). */
  readonly dataUserId: string;
  /** The family's IANA zone. */
  readonly timeZone: string;
  readonly now: Date;
}

type Row = Readonly<Record<string, unknown>>;

function recordOf(row: Row): Readonly<Record<string, unknown>> {
  const record = row['record'];
  return typeof record === 'object' && record !== null ? (record as Record<string, unknown>) : {};
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function rawDue(value: unknown): string | undefined {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? undefined : value.toISOString();
  return typeof value === 'string' && value !== '' ? value : undefined;
}

async function termEndDatesOf(database: Db, dataUserId: string): Promise<Map<string, string>> {
  const terms = await database
    .collection('slc_academic_terms')
    .find({ userId: dataUserId, deletedAt: null })
    .toArray();
  const out = new Map<string, string>();
  for (const term of terms) {
    const id = text(term['externalId']);
    const end = text(recordOf(term)['endDate']);
    if (id && end) out.set(id, end);
  }
  return out;
}

async function courseNamesOf(
  database: Db,
  dataUserId: string,
  courseIds: readonly string[]
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (courseIds.length === 0) return out;
  const courses = await database
    .collection('slc_courses')
    .find({ userId: dataUserId, deletedAt: null, externalId: { $in: [...courseIds] } })
    .toArray();
  for (const course of courses) {
    const id = text(course['externalId']);
    const record = recordOf(course);
    const name = text(record['name']) || text(record['title']);
    if (id && name) out.set(id, name);
  }
  return out;
}

/**
 * Everything missing for one child now, most overdue first, by the board's rule (see the
 * module comment). Reads every assignment row of the child, not only the missing ones:
 * Skyward's gradebook rows are what retire its stale missing-list rows.
 */
export async function loadCurrentMissingWork(
  database: Db,
  input: ILoadMissingWorkInput
): Promise<ICurrentMissingWork[]> {
  const rows = collapseSkywardMissingRows(
    await database
      .collection('slc_assignments')
      .find(input.filter, {
        projection: {
          userId: 1,
          provider: 1,
          adapterId: 1,
          studentExternalId: 1,
          courseExternalId: 1,
          externalId: 1,
          observedAt: 1,
          'record.title': 1,
          'record.dueAt': 1,
          'record.status': 1,
          'record.termExternalId': 1,
        },
      })
      .toArray()
  );
  const marked = rows.filter((row) => recordOf(row)['status'] === 'missing');
  if (marked.length === 0) return [];

  const [termEndDates, semesterStartYmd] = await Promise.all([
    termEndDatesOf(database, input.dataUserId),
    getCurrentSemesterStart(database, input.dataUserId, input.now),
  ]);
  const context: IMissingWorkContext = { termEndDates, semesterStartYmd, now: input.now };
  const missing = marked.filter((row) => {
    const record = recordOf(row);
    return stillCountsAsMissing(
      {
        assignmentExternalId: text(row['externalId']),
        dueAt: record['dueAt'],
        termExternalId: text(record['termExternalId']) || undefined,
      },
      context
    );
  });
  const names = await courseNamesOf(database, input.dataUserId, [
    ...new Set(missing.map((row) => text(row['courseExternalId'])).filter((id) => id !== '')),
  ]);

  const out = missing.map((row): ICurrentMissingWork => {
    const record = recordOf(row);
    const courseExternalId = text(row['courseExternalId']);
    const stored = rawDue(record['dueAt']);
    const dueAt = effectiveDueAt(record['dueAt'], input.timeZone, row['provider']);
    return {
      assignmentExternalId: text(row['externalId']),
      courseExternalId,
      title: text(record['title']) || 'Assignment',
      course: names.get(courseExternalId) ?? courseExternalId,
      ...(stored !== undefined ? { rawDueAt: stored } : {}),
      ...(dueAt !== undefined
        ? {
            dueAt,
            daysAgo: Math.max(0, localCalendarDaysBetween(dueAt, input.now, input.timeZone)),
          }
        : {}),
    };
  });
  // Most overdue first; work with no due date last.
  const dueMs = (work: ICurrentMissingWork): number =>
    work.dueAt?.getTime() ?? Number.MAX_SAFE_INTEGER;
  return out.sort((a, b) => dueMs(a) - dueMs(b));
}

/** Why one row its portal marks missing does or does not count. */
export type MissingVerdict =
  'counts' | 'term-ended' | 'before-current-semester' | SkywardHideReason;

export interface IMissingExplainRow {
  readonly externalId: string;
  readonly provider: string;
  readonly course: string;
  readonly title: string;
  /** The due value as stored. */
  readonly storedDue?: string;
  /** When the portal last reported this row. */
  readonly observedAt?: string;
  readonly verdict: MissingVerdict;
}

export interface IMissingExplanation {
  readonly timeZone: string;
  readonly semesterStartYmd?: string;
  /** Every row of the child by its stored status (what the portals said). */
  readonly statusCounts: Readonly<Record<string, number>>;
  /** Rows the portals mark missing, before any rule. */
  readonly markedMissing: number;
  /** Rows that count: the number the board and the texts show. */
  readonly counted: number;
  readonly byVerdict: Readonly<Record<string, number>>;
  /** The rows marked missing, each with its verdict (at most `MAX_EXPLAIN_ROWS`). */
  readonly rows: readonly IMissingExplainRow[];
}

export const MAX_EXPLAIN_ROWS = 200;

/**
 * `loadCurrentMissingWork` showing its working: every row the portals mark missing, with the
 * rule that keeps or drops it. `counted` always equals what `loadCurrentMissingWork` returns.
 */
export async function explainMissingWork(
  database: Db,
  input: ILoadMissingWorkInput
): Promise<IMissingExplanation> {
  const rows = await database
    .collection('slc_assignments')
    .find(input.filter, {
      projection: {
        userId: 1,
        provider: 1,
        adapterId: 1,
        studentExternalId: 1,
        courseExternalId: 1,
        externalId: 1,
        observedAt: 1,
        'record.title': 1,
        'record.dueAt': 1,
        'record.status': 1,
        'record.termExternalId': 1,
      },
    })
    .toArray();

  const statusCounts: Record<string, number> = {};
  for (const row of rows) {
    const status = text(recordOf(row)['status']) || '(none)';
    statusCounts[status] = (statusCounts[status] ?? 0) + 1;
  }

  const hidden = skywardHideReasons(rows);
  const marked = rows.filter((row) => recordOf(row)['status'] === 'missing');
  const [termEndDates, semesterStartYmd] = await Promise.all([
    termEndDatesOf(database, input.dataUserId),
    getCurrentSemesterStart(database, input.dataUserId, input.now),
  ]);
  const withSemester: IMissingWorkContext = { termEndDates, semesterStartYmd, now: input.now };
  const withoutSemester: IMissingWorkContext = { termEndDates, now: input.now };
  const names = await courseNamesOf(database, input.dataUserId, [
    ...new Set(marked.map((row) => text(row['courseExternalId'])).filter((id) => id !== '')),
  ]);

  const byVerdict: Record<string, number> = {};
  const out: IMissingExplainRow[] = [];
  for (const row of marked) {
    const record = recordOf(row);
    const candidate: IMissingWorkCandidate = {
      assignmentExternalId: text(row['externalId']),
      dueAt: record['dueAt'],
      termExternalId: text(record['termExternalId']) || undefined,
    };
    let verdict: MissingVerdict;
    const hiddenBecause = hidden.get(slcAssignmentRowKey(row));
    if (hiddenBecause !== undefined) verdict = hiddenBecause;
    else if (!stillCountsAsMissing(candidate, withoutSemester)) verdict = 'term-ended';
    else if (!stillCountsAsMissing(candidate, withSemester)) verdict = 'before-current-semester';
    else verdict = 'counts';
    byVerdict[verdict] = (byVerdict[verdict] ?? 0) + 1;
    if (out.length < MAX_EXPLAIN_ROWS) {
      const courseId = text(row['courseExternalId']);
      const stored = rawDue(record['dueAt']);
      const observed = rawDue(row['observedAt']);
      out.push({
        externalId: candidate.assignmentExternalId,
        provider: text(row['provider']),
        course: names.get(courseId) ?? courseId,
        title: text(record['title']) || 'Assignment',
        ...(stored !== undefined ? { storedDue: stored } : {}),
        ...(observed !== undefined ? { observedAt: observed } : {}),
        verdict,
      });
    }
  }
  return {
    timeZone: input.timeZone,
    ...(semesterStartYmd !== undefined ? { semesterStartYmd } : {}),
    statusCounts,
    markedMissing: marked.length,
    counted: byVerdict['counts'] ?? 0,
    byVerdict,
    rows: out,
  };
}
