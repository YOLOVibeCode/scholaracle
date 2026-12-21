import type { Db } from 'mongodb';
import {
  INGEST_REACT_JOB_TYPE,
  createReminderSink,
  sendStudentMissingHeadsUp,
  type IIngestReactBatchItem,
  type IJob,
  type MongoQueue,
} from '@scholaracle/agents';
import type { IAssetStore } from '../../../services/assets/IAssetStore';
import { logger } from '../../../logger';
import { queueTermSummaries } from './termSummaries';
import {
  alertBaselineFromBatch,
  generateAlertsFromIngestedAssignments,
  runPostIngestStep,
  type IAlertBaseline,
} from './ingest';

/**
 * Drains the per-account "react after sync" jobs (`INGEST_REACT_JOB_TYPE`).
 *
 * `/runs/:id/complete` only commits and pushes the account's one react job back; this is
 * where the account reacts, once, on the joined view:
 *
 *  1. the join/AI step (`runPostIngestIntelligence`: material matching, vision describe;
 *     consent- and budget-gated), unless it already ran for the latest runs (a retry);
 *  2. `generateAlertsFromIngestedAssignments`: missing-work and due-soon rows, the
 *     cross-source reconciliation (Canvas work matched to graded Skyward work is not
 *     alerted), and one notify job per child for newly missing work, with every first-sync
 *     source in the batch as a baseline (its backlog is recorded, nobody is messaged).
 *
 * It runs in the API process, which has that code and its configuration (asset store,
 * AI relay). Any number of instances can run it: a job is claimed atomically, there is one
 * job per account, and a run that lands mid-react is kept for one more react after it.
 */

/** How often an idle drainer looks for due jobs. */
const DEFAULT_POLL_MS = 5_000;
/** How often a running react refreshes its lock. */
const DEFAULT_HEARTBEAT_MS = 60_000;
/** A react whose lock is older than this was dropped (process died) and is taken back. */
const DEFAULT_STALLED_MS = 5 * 60_000;
/** How often the drainer looks for stalled reacts. */
const STALLED_SWEEP_MS = 60_000;

export interface IIngestReactDeps {
  readonly database: Db;
  readonly queue: MongoQueue;
  readonly assetStore?: IAssetStore;
  /** The clock. Tests inject it. */
  readonly clock?: () => Date;
  /** The site's address for the links in a student's email. Default: BASE_URL, then the site. */
  readonly webOrigin?: string;
  /** Tells a student about new missing work. Tests replace it; the default is the real sink. */
  readonly tellStudent?: (studentId: string) => Promise<unknown>;
}
function defaultWebOrigin(): string {
  return (
    process.env['BASE_URL'] ||
    process.env['WEB_URL'] ||
    process.env['NEXT_PUBLIC_APP_URL'] ||
    'https://scholarmancy.com'
  );
}

function batchItems(job: IJob): readonly IIngestReactBatchItem[] {
  const raw = Array.isArray(job.batch) ? job.batch : [];
  return raw.filter(
    (item): item is IIngestReactBatchItem =>
      typeof item === 'object' &&
      item !== null &&
      typeof (item as { runId?: unknown }).runId === 'string'
  );
}

/** One react: the join/AI step, then alerts. Throws when the alerts step fails (retried). */
export async function processIngestReactJob(job: IJob, deps: IIngestReactDeps): Promise<void> {
  const now = (deps.clock ?? ((): Date => new Date()))();
  const userId = job.data['userId'];
  if (typeof userId !== 'string' || userId === '') {
    throw new Error('ingest react job has no userId');
  }
  const items = batchItems(job);
  const baselines = items
    .map((item) => alertBaselineFromBatch(item.baseline))
    .filter((baseline): baseline is IAlertBaseline => baseline !== undefined);

  // A retry after the alerts step failed does not pay for the AI step twice.
  const ranAt = job.data['intelligenceRanAt'];
  const lastQueuedAt = job.lastQueuedAt;
  const isIntelligenceCurrent =
    ranAt instanceof Date && lastQueuedAt instanceof Date && ranAt >= lastQueuedAt;
  if (!isIntelligenceCurrent) {
    const post = await runPostIngestStep({
      database: deps.database,
      userId,
      assetStore: deps.assetStore,
    });
    await deps.queue.setJobData(job._id.toString(), {
      intelligenceRanAt: now,
      // Sticky: the next `/complete` reports AI_BUDGET until a react gets through.
      aiBudgetHitAt: post.aiBudgetHit ? now : null,
    });
  }

  const found = await generateAlertsFromIngestedAssignments({
    database: deps.database,
    userId,
    queue: deps.queue,
    baselines,
    now,
  });
  // A grading period that has closed, and newly posted semester / exam / final marks, are told
  // to each child's adults once. A failure here never stops the rest of the react.
  try {
    await queueTermSummaries({
      database: deps.database,
      userId,
      queue: deps.queue,
      now,
      webOrigin: deps.webOrigin ?? defaultWebOrigin(),
    });
  } catch (err: unknown) {
    logger.warn({ err, job: 'ingest-react', jobId: job._id.toString() }, 'term summaries failed');
  }
  // A child with a student login hears about new missing work right after the sync (once per
  // sync per child). The adults hear in the daily summary, or at once when it is serious (the
  // escalation rule, run by the workers from the events the alerts step recorded).
  const sink = createReminderSink({
    database: deps.database,
    queue: deps.queue,
    webOrigin: deps.webOrigin ?? defaultWebOrigin(),
  });
  const tellStudent =
    deps.tellStudent ??
    ((studentId: string): Promise<unknown> =>
      sendStudentMissingHeadsUp(
        { database: deps.database, sink, clock: { now: () => now } },
        studentId
      ));
  for (const child of found) {
    try {
      await tellStudent(child.studentId);
    } catch (err: unknown) {
      // The sync's other messages stand: a failed heads-up is logged, never retried as a react.
      logger.warn(
        { err, job: 'ingest-react', jobId: job._id.toString() },
        'student heads-up failed'
      );
    }
  }
  logger.info(
    {
      job: 'ingest-react',
      jobId: job._id.toString(),
      runs: items.length,
      baselines: baselines.length,
      intelligence: isIntelligenceCurrent ? 'already-ran' : 'ran',
    },
    'account reacted to its joined sync'
  );
}

export interface IIngestReactRunnerOptions extends IIngestReactDeps {
  readonly pollIntervalMs?: number;
  readonly heartbeatMs?: number;
  readonly stalledAfterMs?: number;
}

/** Claims due react jobs and runs them, one at a time per instance. */
export class IngestReactRunner {
  private readonly _deps: IIngestReactRunnerOptions;
  private readonly _pollMs: number;
  private readonly _heartbeatMs: number;
  private readonly _stalledMs: number;
  private _running = false;
  private _loop?: Promise<void>;
  private _wake?: () => void;
  private _lastSweep = 0;

  public constructor(options: IIngestReactRunnerOptions) {
    this._deps = options;
    this._pollMs = options.pollIntervalMs ?? DEFAULT_POLL_MS;
    this._heartbeatMs = options.heartbeatMs ?? DEFAULT_HEARTBEAT_MS;
    this._stalledMs = options.stalledAfterMs ?? DEFAULT_STALLED_MS;
  }

  private _now(): Date {
    return (this._deps.clock ?? ((): Date => new Date()))();
  }

  /** Claims one due react job and runs it. False when none is due. */
  public async runOnce(): Promise<boolean> {
    const { queue } = this._deps;
    const job = await queue.getNextJob({ type: INGEST_REACT_JOB_TYPE, now: this._now() });
    if (job === null) return false;
    const jobId = job._id.toString();
    const heartbeat = setInterval(() => {
      queue.touch(jobId).catch((err: unknown) => {
        logger.warn({ err, jobId, job: 'ingest-react' }, 'react heartbeat failed');
      });
    }, this._heartbeatMs);
    heartbeat.unref?.();
    try {
      await processIngestReactJob(job, this._deps);
      await queue.completeDebounced(jobId, this._now());
    } catch (err: unknown) {
      logger.error({ err, jobId, job: 'ingest-react' }, 'account react failed');
      await queue.failDebounced(jobId, err instanceof Error ? err : new Error(String(err)));
    } finally {
      clearInterval(heartbeat);
    }
    return true;
  }

  /** Runs every due react job (tests, and each tick of the loop). Returns how many ran. */
  public async drain(): Promise<number> {
    let count = 0;
    while (await this.runOnce()) count += 1;
    return count;
  }

  /** Takes back reacts whose process died mid-run. */
  public async sweepStalled(): Promise<number> {
    return this._deps.queue.resetStalledJobs({
      type: INGEST_REACT_JOB_TYPE,
      olderThanMs: this._stalledMs,
      now: this._now(),
    });
  }

  public start(): void {
    if (this._running) return;
    this._running = true;
    this._loop = this._run();
  }

  public async stop(): Promise<void> {
    this._running = false;
    this._wake?.();
    await this._loop;
  }

  private async _run(): Promise<void> {
    while (this._running) {
      try {
        const nowMs = this._now().getTime();
        if (nowMs - this._lastSweep >= STALLED_SWEEP_MS) {
          this._lastSweep = nowMs;
          const reset = await this.sweepStalled();
          if (reset > 0) logger.warn({ reset, job: 'ingest-react' }, 'took back stalled reacts');
        }
        await this.drain();
      } catch (err: unknown) {
        logger.error({ err, job: 'ingest-react' }, 'react drainer loop error');
      }
      if (!this._running) break;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, this._pollMs);
        timer.unref?.();
        this._wake = (): void => {
          clearTimeout(timer);
          resolve();
        };
      });
    }
  }
}
