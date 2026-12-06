import { ObjectId, type Db } from 'mongodb';

/**
 * The per-account "react after sync" job.
 *
 * A family's sync lands as several runs, one source after another (each child's Aeries,
 * Skyward, ParentSquare...). Each run's `/complete` commits its data and pushes this one job
 * back (`MongoQueue.addDebounced`, keyed by account). It runs once the runs have stopped
 * landing for `INGEST_REACT_QUIET_MS`, capped at `INGEST_REACT_MAX_WAIT_MS` after the first,
 * and only then does the account react: the join/AI step, then missing-work alerts and their
 * messages. So nothing is told from one source before the others have landed and been joined.
 *
 * The API drains these jobs (it has the alert, join and AI code and their configuration).
 */
export const INGEST_REACT_JOB_TYPE = 'ingest_react';
export const INGEST_REACT_JOB_NAME = 'react-after-sync';

/** Quiet time after the latest run of a sync before the account reacts. */
export const INGEST_REACT_QUIET_MS = 5 * 60_000;
/** The longest a react waits after the first run of a batch, however many more land. */
export const INGEST_REACT_MAX_WAIT_MS = 30 * 60_000;

/**
 * A react this far past its time is taken to be stuck (its drainer is down), and reminders
 * stop waiting for it.
 */
const STUCK_REACT_MS = 15 * 60_000;
/** A held reminder looks again this long after the react's time. */
const HOLD_MARGIN_MS = 60_000;

/** The job's dedupe key: one react job per account (the data owner's user id). */
export function ingestReactJobKey(userId: string): string {
  return `${INGEST_REACT_JOB_TYPE}:${userId}`;
}

/** One `/complete` the react job covers (an item of its batch). */
export interface IIngestReactBatchItem {
  readonly runId: string;
  /** Set when the run was its source's first committed run: its backlog is not messaged. */
  readonly baseline?: {
    readonly provider: string;
    readonly studentExternalIds?: readonly string[];
  };
}

/**
 * When a reminder about the child should look again because the owner's account has a
 * react waiting or running, or null when there is none (or it looks stuck). Reminders go
 * out on the joined view too: work one portal shows missing may be graded in another whose
 * run has not landed yet.
 */
export async function reminderHoldForPendingReact(
  db: Db,
  studentId: string,
  now: Date
): Promise<Date | null> {
  if (!ObjectId.isValid(studentId)) return null;
  const student = await db
    .collection('students')
    .findOne({ _id: new ObjectId(studentId) }, { projection: { userId: 1 } });
  const owner = student?.['userId'];
  if (owner === undefined || owner === null) return null;
  const react = await db.collection('jobs').findOne(
    {
      dedupeKey: ingestReactJobKey(String(owner)),
      status: { $in: ['pending', 'processing'] },
    },
    { projection: { scheduledFor: 1, status: 1, lockedAt: 1 } }
  );
  if (react === null) return null;
  // Waiting: its time. Running: its lock, which the drainer keeps fresh while it works.
  const mark = react['status'] === 'processing' ? react['lockedAt'] : react['scheduledFor'];
  if (!(mark instanceof Date)) return null;
  if (mark.getTime() < now.getTime() - STUCK_REACT_MS) return null;
  return new Date(Math.max(mark.getTime(), now.getTime()) + HOLD_MARGIN_MS);
}
