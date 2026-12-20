import { ObjectId, type Db, type Document } from 'mongodb';
import {
  isSyncChangeKind,
  type GradeChangeDirection,
  type SyncChangeKind,
} from '@scholaracle/contracts';

/**
 * "Changed in the latest sync", both halves in one place.
 *
 * Ingest (`applyOps`) asks `assignmentChange` / `gradeSnapshotChange` whether an upsert
 * changed something a parent cares about and, when it did, writes `syncChangeFields` on the
 * row. A re-observation that changes nothing writes none of them, so the row keeps the mark
 * of the sync that last changed it.
 *
 * The read side (`latestCommittedRunIds` + `syncChangeMarkOf`) says a row is changed since
 * the last sync when the run that changed it is its source's most recent committed run: the
 * mark shows until that source syncs again.
 */

/** What a sync changed about a row. */
export interface IRowChange {
  readonly kind: SyncChangeKind;
  /** Course grades only: which way the grade moved. */
  readonly direction?: GradeChangeDirection;
}

/** The fields ingest writes on a row a sync changed. */
export interface ISyncChangeFields {
  readonly changedAt: Date;
  readonly changeKind: SyncChangeKind;
  readonly changedRunId: string;
  readonly changeDirection?: GradeChangeDirection;
}

/** What the API reports for a row. */
export interface ISyncChangeMarkFields {
  readonly changedSinceLastSync: boolean;
  readonly changeKind?: SyncChangeKind;
  readonly changeDirection?: GradeChangeDirection;
}

type RecordLike = Readonly<Record<string, unknown>>;

/** undefined, null and '' are all "nothing"; strings are trimmed; numbers kept as they are. */
function norm(value: unknown): unknown {
  if (value === undefined || value === null) return null;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed === '' ? null : trimmed;
  }
  return value;
}

function same(a: unknown, b: unknown): boolean {
  const x = norm(a);
  const y = norm(b);
  if (typeof x === 'number' && typeof y === 'number') return Math.abs(x - y) < 1e-9;
  return x === y;
}

function statusOf(record: RecordLike): string | null {
  const status = norm(record['status']);
  return typeof status === 'string' ? status.toLowerCase() : null;
}

function isMissing(record: RecordLike): boolean {
  return statusOf(record) === 'missing' || record['isMissing'] === true;
}

const SCORE_FIELDS = ['pointsEarned', 'pointsPossible', 'percentScore', 'letterGrade'] as const;

/**
 * What an assignment upsert changed, or null when nothing a parent cares about changed.
 * `prev` undefined means the row is new (or was gone and came back). Missing / no longer
 * missing win over a score, a score over a status, a status over a due date.
 */
export function assignmentChange(
  prev: RecordLike | undefined,
  next: RecordLike
): IRowChange | null {
  if (prev === undefined) return { kind: 'new' };
  const wasMissing = isMissing(prev);
  const nowMissing = isMissing(next);
  if (!wasMissing && nowMissing) return { kind: 'missing' };
  if (wasMissing && !nowMissing) return { kind: 'resolved' };
  if (SCORE_FIELDS.some((field) => !same(prev[field], next[field]))) return { kind: 'grade' };
  if (statusOf(prev) !== statusOf(next)) return { kind: 'status' };
  if (!same(prev['dueAt'], next['dueAt'])) return { kind: 'due' };
  return null;
}

function percentOf(record: RecordLike): number | null {
  const raw = record['percentGrade'] ?? record['grade'];
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : null;
}

const LETTER_RANK = ['F', 'D-', 'D', 'D+', 'C-', 'C', 'C+', 'B-', 'B', 'B+', 'A-', 'A', 'A+'];

function letterRank(record: RecordLike): number {
  const letter = norm(record['letterGrade']);
  return typeof letter === 'string' ? LETTER_RANK.indexOf(letter.toUpperCase()) : -1;
}

/** What a course grade snapshot upsert changed: new, or the grade moved (and which way). */
export function gradeSnapshotChange(
  prev: RecordLike | undefined,
  next: RecordLike
): IRowChange | null {
  if (prev === undefined) return { kind: 'new' };
  // The next grading period starting is not the grade moving.
  const prevTerm = norm(prev['termName']);
  const nextTerm = norm(next['termName']);
  if (typeof prevTerm === 'string' && typeof nextTerm === 'string' && prevTerm !== nextTerm) {
    return null;
  }
  const before = percentOf(prev);
  const after = percentOf(next);
  if (before !== null && after !== null && Math.abs(after - before) >= 0.005) {
    return { kind: 'grade', direction: after > before ? 'up' : 'down' };
  }
  if (!same(prev['letterGrade'], next['letterGrade'])) {
    const from = letterRank(prev);
    const to = letterRank(next);
    if (from >= 0 && to >= 0 && from !== to) {
      return { kind: 'grade', direction: to > from ? 'up' : 'down' };
    }
    return { kind: 'grade' };
  }
  if (before === null && after !== null) return { kind: 'grade' };
  return null;
}

/** The fields to write on a row the sync `runId` changed. */
export function syncChangeFields(change: IRowChange, runId: string, at: Date): ISyncChangeFields {
  return {
    changedAt: at,
    changeKind: change.kind,
    changedRunId: runId,
    ...(change.direction !== undefined ? { changeDirection: change.direction } : {}),
  };
}

/**
 * The most recent committed run of each of the account's sources. A row whose
 * `changedRunId` is one of these was changed by the latest sync of its source.
 */
export async function latestCommittedRunIds(db: Db, userId: string): Promise<ReadonlySet<string>> {
  const owners: unknown[] = [userId];
  if (ObjectId.isValid(userId)) owners.push(new ObjectId(userId));
  const rows = await db
    .collection('slc_runs')
    .aggregate<{ runId?: unknown }>([
      { $match: { userId: { $in: owners }, status: 'committed' } },
      { $sort: { committedAt: -1 } },
      { $group: { _id: '$sourceId', runId: { $first: '$runId' } } },
    ])
    .toArray();
  return new Set(rows.map((row) => row.runId).filter((id): id is string => typeof id === 'string'));
}

/** The mark the API reports for a row, given the account's latest committed runs. */
export function syncChangeMarkOf(
  doc: Document | undefined,
  latestRunIds: ReadonlySet<string>
): ISyncChangeMarkFields {
  const runId = doc?.['changedRunId'];
  const kind = doc?.['changeKind'];
  if (typeof runId !== 'string' || !latestRunIds.has(runId) || !isSyncChangeKind(kind)) {
    return { changedSinceLastSync: false };
  }
  const direction = doc?.['changeDirection'];
  return {
    changedSinceLastSync: true,
    changeKind: kind,
    ...(direction === 'up' || direction === 'down' ? { changeDirection: direction } : {}),
  };
}
