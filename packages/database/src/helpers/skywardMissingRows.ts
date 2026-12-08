/**
 * Skyward reports one piece of missing work twice: on its "Missing Assignments" list (rows keyed
 * `skyward-missing-…`) and as an "M" in the course gradebook (rows keyed `skyward-assign-…`).
 * Nothing ever deletes a missing-list row either: once the work is turned in, the list just stops
 * naming it, so the old row keeps saying `missing`. And Skyward sends no term dates, so the
 * term-ended check never retires last term's missing work.
 *
 * Readers that count or alert on assignments run their rows through these helpers so each piece
 * of work counts once. Read-time only: no row is deleted or rewritten.
 */

import type { Db } from 'mongodb';

const MISSING_LIST_PREFIX = 'skyward-missing-';
const GRADEBOOK_PREFIX = 'skyward-assign-';

/** Gradebook statuses that say nothing about the work yet. */
const UNDECIDED_GRADEBOOK_STATUSES = new Set(['', 'unknown']);

type SlcRow = Readonly<Record<string, unknown>>;

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function recordOf(row: SlcRow): Readonly<Record<string, unknown>> {
  const rec = row['record'];
  return typeof rec === 'object' && rec !== null ? (rec as Record<string, unknown>) : {};
}

function observedMs(row: SlcRow): number {
  const raw = row['observedAt'];
  if (raw instanceof Date) return raw.getTime();
  return typeof raw === 'string' ? Date.parse(raw) : NaN;
}

/** `YYYY-MM-DD` of a due date (ISO string, date-only string or Date), or '' when unknown. */
function dueDay(dueAt: unknown): string {
  if (dueAt instanceof Date) {
    return Number.isNaN(dueAt.getTime()) ? '' : dueAt.toISOString().slice(0, 10);
  }
  return text(dueAt).slice(0, 10);
}

function isSkywardAssignmentId(externalId: string): boolean {
  return externalId.startsWith(MISSING_LIST_PREFIX) || externalId.startsWith(GRADEBOOK_PREFIX);
}

/** One portal source's rows for one student: every row one sync writes shares its timestamp. */
function sourceKey(row: SlcRow): string {
  return [row['userId'], row['provider'], row['adapterId'], row['studentExternalId']]
    .map(text)
    .join('|');
}

/** The same piece of work: same source and student, course, title and due day. */
function workKey(row: SlcRow): string {
  const rec = recordOf(row);
  const title = text(rec['title'])
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
  return [sourceKey(row), text(row['courseExternalId']), title, dueDay(rec['dueAt'])].join('|');
}

/** Identifies one stored assignment row across separate reads of the collection. */
export function slcAssignmentRowKey(row: SlcRow): string {
  return [sourceKey(row), text(row['courseExternalId']), text(row['externalId'])].join('|');
}

/**
 * Keys (`slcAssignmentRowKey`) of the Skyward rows that must not count, so one piece of work
 * counts once:
 *  - A missing-list row the source's latest sync did not refresh is stale: Skyward stopped
 *    listing it, usually because the work was turned in. The latest sync is the newest
 *    `observedAt` among that source's Skyward assignment rows for the student.
 *  - A current missing-list row with a gradebook row for the same work gives way to the
 *    gradebook when the gradebook, as of the same sync, has its own status (graded, missing, …).
 *    When the gradebook has no status yet (`unknown`) or was not read that sync, the
 *    missing-list row stands for the work and the gradebook row is hidden instead.
 *
 * Needs every Skyward assignment row of the students concerned (any status), not just the
 * missing ones: the gradebook rows decide.
 */
export function hiddenSkywardRowKeys(rows: readonly SlcRow[]): Set<string> {
  return new Set(skywardHideReasons(rows).keys());
}

/** Why a Skyward row does not count. */
export type SkywardHideReason =
  /** The source's latest sync did not refresh this missing-list row: Skyward stopped listing it. */
  | 'stale-list-row'
  /** The gradebook row for the same work has its own status, so the list row gives way. */
  | 'gradebook-decides'
  /** The list row stands for the work, so the gradebook row for it is hidden instead. */
  | 'duplicate-gradebook-row';

/** `hiddenSkywardRowKeys` with the reason each row is hidden. */
export function skywardHideReasons(rows: readonly SlcRow[]): Map<string, SkywardHideReason> {
  const latestBySource = new Map<string, number>();
  const gradebookByWork = new Map<string, SlcRow[]>();
  const missingList: SlcRow[] = [];
  for (const row of rows) {
    const externalId = text(row['externalId']);
    if (!isSkywardAssignmentId(externalId)) continue;
    const seen = observedMs(row);
    const source = sourceKey(row);
    if (!Number.isNaN(seen) && seen > (latestBySource.get(source) ?? -Infinity)) {
      latestBySource.set(source, seen);
    }
    if (externalId.startsWith(MISSING_LIST_PREFIX)) {
      missingList.push(row);
      continue;
    }
    const work = workKey(row);
    gradebookByWork.set(work, [...(gradebookByWork.get(work) ?? []), row]);
  }

  const hidden = new Map<string, SkywardHideReason>();
  for (const row of missingList) {
    const seen = observedMs(row);
    const latest = latestBySource.get(sourceKey(row));
    if (latest !== undefined && seen < latest) {
      hidden.set(slcAssignmentRowKey(row), 'stale-list-row');
      continue;
    }
    const gradebook = gradebookByWork.get(workKey(row)) ?? [];
    if (gradebook.length === 0) continue;
    const gradebookDecides = gradebook.some(
      (g) =>
        !(observedMs(g) < seen) &&
        !UNDECIDED_GRADEBOOK_STATUSES.has(text(recordOf(g)['status']).trim().toLowerCase())
    );
    if (gradebookDecides) {
      hidden.set(slcAssignmentRowKey(row), 'gradebook-decides');
    } else {
      for (const g of gradebook) hidden.set(slcAssignmentRowKey(g), 'duplicate-gradebook-row');
    }
  }
  return hidden;
}

/** `rows` without the Skyward rows `hiddenSkywardRowKeys` hides; other rows pass untouched. */
export function collapseSkywardMissingRows<T extends SlcRow>(rows: readonly T[]): T[] {
  const hidden = hiddenSkywardRowKeys(rows);
  if (hidden.size === 0) return [...rows];
  return rows.filter((row) => !hidden.has(slcAssignmentRowKey(row)));
}

/** `hiddenSkywardRowKeys` over one owner's whole account, for readers that query by status. */
export async function hiddenSkywardRowKeysForUser(
  database: Db,
  userId: string
): Promise<Set<string>> {
  const rows = await database
    .collection('slc_assignments')
    .find(
      { userId, deletedAt: null, externalId: { $regex: '^skyward-(missing|assign)-' } },
      {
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
        },
      }
    )
    .toArray();
  return hiddenSkywardRowKeys(rows);
}

/**
 * Skyward sends no term dates, so missing work never reaches a term end. Fallback: Skyward work
 * due before the current semester started (`getCurrentSemesterStart`, the cutoff missing-work
 * alerts already use) belongs to a past term and no longer counts as missing. Rows from other
 * providers keep their own term check and are never matched here.
 */
export function isPastTermSkywardWork(
  externalId: unknown,
  dueAt: unknown,
  semesterStartYmd: string
): boolean {
  if (!isSkywardAssignmentId(text(externalId))) return false;
  const day = dueDay(dueAt);
  return day !== '' && day < semesterStartYmd;
}
