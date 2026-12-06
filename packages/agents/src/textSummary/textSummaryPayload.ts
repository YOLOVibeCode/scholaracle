import type { Db } from 'mongodb';
import {
  AlertType,
  TEXT_SUMMARY_MAX_ITEMS,
  type ITextSummaryChild,
  type ITextSummaryItem,
} from '@scholaracle/contracts';
import {
  loadCurrentMissingWork,
  type ICurrentMissingWork,
  type Student,
} from '@scholaracle/database';
import { resolveStudentTimeZone } from '../studio/resolveStudentTimeZone';
import { slcQueryForChild } from '../studio/slcStudentRows';
import { firstNameOf } from '../text/firstName';

/**
 * Everything missing for this child now, by the action board's rule
 * (`loadCurrentMissingWork`): the child's own rows, read in the family's time zone.
 */
export async function loadChildMissingWork(
  database: Db,
  student: Student,
  now: Date
): Promise<ICurrentMissingWork[]> {
  const filter = await slcQueryForChild(database, student);
  if (filter === null) return [];
  const timeZone = await resolveStudentTimeZone(database, student);
  return loadCurrentMissingWork(database, {
    filter,
    dataUserId: student.dataUserId(),
    timeZone,
    now,
  });
}

/**
 * The same piece of work as an alert describes it and as the board lists it: its title
 * (letters and digits only) and the day it was due as stored. Both come from the same row.
 */
export function missingWorkKey(title: unknown, dueAt: unknown): string {
  const name = (typeof title === 'string' ? title : '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  const day =
    dueAt instanceof Date
      ? Number.isNaN(dueAt.getTime())
        ? ''
        : dueAt.toISOString().slice(0, 10)
      : typeof dueAt === 'string'
        ? dueAt.slice(0, 10)
        : '';
  return `${name}|${day}`;
}

/** What marks a piece of missing work new: its id, or its title and due day. */
export interface INewMissingWork {
  readonly externalIds: ReadonlySet<string>;
  readonly keys: ReadonlySet<string>;
}

export function isNewMissingWork(work: ICurrentMissingWork, fresh: INewMissingWork): boolean {
  return (
    (work.assignmentExternalId !== '' && fresh.externalIds.has(work.assignmentExternalId)) ||
    fresh.keys.has(missingWorkKey(work.title, work.rawDueAt))
  );
}

/**
 * The child's newly missing work since `since`: the missing-work alerts raised for them after
 * it, except those of a source's first sync (`relatedData.baseline`), which only record what
 * was already there.
 */
export async function newMissingWorkSince(
  database: Db,
  student: Student,
  since: Date
): Promise<INewMissingWork> {
  const studentId = student._id?.toString() ?? '';
  const externalIds = new Set<string>();
  const keys = new Set<string>();
  if (studentId === '') return { externalIds, keys };
  const alerts = await database
    .collection('alerts')
    .find(
      {
        userId: student.dataUserId(),
        studentId,
        type: AlertType.MISSING_ASSIGNMENT,
        createdAt: { $gt: since },
        'relatedData.baseline': { $ne: true },
      },
      { projection: { relatedData: 1 } }
    )
    .toArray();
  for (const alert of alerts) {
    const data = (alert['relatedData'] ?? {}) as Record<string, unknown>;
    const externalId = data['externalId'];
    if (typeof externalId === 'string' && externalId !== '') externalIds.add(externalId);
    keys.add(missingWorkKey(data['title'] ?? data['assignment'], data['dueAt']));
  }
  return { externalIds, keys };
}

function itemOf(work: ICurrentMissingWork, isNew: boolean): ITextSummaryItem {
  return {
    title: work.title,
    course: work.course,
    ...(work.dueAt !== undefined ? { dueAt: work.dueAt.toISOString() } : {}),
    ...(work.daysAgo !== undefined ? { daysAgo: work.daysAgo } : {}),
    isNew,
  };
}

/** New first, then the most overdue. */
function byNewThenOverdue(a: ITextSummaryItem, b: ITextSummaryItem): number {
  if (a.isNew !== b.isNew) return a.isNew ? -1 : 1;
  return (b.daysAgo ?? -1) - (a.daysAgo ?? -1);
}

/**
 * One child's part of a summary record: every missing item (new ones marked), kept up to
 * TEXT_SUMMARY_MAX_ITEMS, with counts that cover all of them.
 *
 * @param extra - new work the board does not list (yet): shown and counted as well
 * @param newAtLeast - the count of new work the message reports, when it knows more than the
 *   items show (an alert keeps at most 25 of them)
 */
export function summaryChildOf(
  student: Student,
  missing: readonly ICurrentMissingWork[],
  fresh: INewMissingWork,
  extra: readonly ITextSummaryItem[] = [],
  newAtLeast = 0
): ITextSummaryChild {
  const items = [
    ...missing.map((work) => itemOf(work, isNewMissingWork(work, fresh))),
    ...extra,
  ].sort(byNewThenOverdue);
  const missingNew = Math.max(newAtLeast, items.filter((item) => item.isNew).length);
  return {
    studentId: student._id?.toString() ?? '',
    name: firstNameOf(student.name, 'Your child'),
    missingTotal: Math.max(items.length, missingNew),
    missingNew,
    items: items.slice(0, TEXT_SUMMARY_MAX_ITEMS),
  };
}
