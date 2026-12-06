import type { Db, Collection, ObjectId, Document } from 'mongodb';
import { MongoServerError, ObjectId as MongoObjectId } from 'mongodb';
import { getErrorReporter } from '@scholaracle/contracts';
import { logger } from '../../logger';

export interface IJobData {
  readonly type: string;
  readonly name: string;
  readonly data: Record<string, unknown>;
  readonly scheduledFor?: Date;
  readonly priority?: number;
  readonly maxAttempts?: number;
}

export interface IJobOptions {
  readonly priority?: number;
  readonly delay?: number;
  readonly maxAttempts?: number;
  /** Absolute send time. Wins over `delay` when both are set. */
  readonly scheduledFor?: Date;
}

export interface IJob {
  readonly _id: ObjectId;
  readonly type: string;
  readonly name: string;
  readonly data: Record<string, unknown>;
  readonly scheduledFor: Date;
  readonly priority: number;
  readonly status: 'pending' | 'processing' | 'completed' | 'failed';
  readonly attempts: number;
  readonly maxAttempts: number;
  readonly lockedAt?: Date;
  readonly lockedBy?: string;
  readonly processingStartedAt?: Date;
  readonly completedAt?: Date;
  readonly lastError?: string;
  readonly failedAt?: Date;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  /** Debounced jobs only (`addDebounced`): at most one job document per key, ever. */
  readonly dedupeKey?: string;
  /** Debounced jobs: the first call of the batch this run covers (the wait is capped from it). */
  readonly firstQueuedAt?: Date;
  /** Debounced jobs: the latest call (the quiet window runs from it). */
  readonly lastQueuedAt?: Date;
  /** Debounced jobs: what each call of this batch added, in order. */
  readonly batch?: readonly unknown[];
  /** Debounced jobs: calls that came while the job was running, kept for one more run. */
  readonly nextBatch?: readonly unknown[];
  readonly nextFirstQueuedAt?: Date;
  readonly debounce?: { readonly quietMs: number; readonly maxWaitMs: number };
}

/** `addDebounced`: one job per key that runs once things have gone quiet. */
export interface IDebouncedJobParams {
  readonly type: string;
  readonly name: string;
  /** One job per key (e.g. one per account). */
  readonly key: string;
  /** Merged into the job's `data` on every call (fields already there and not named stay). */
  readonly data: Record<string, unknown>;
  /** Appended to the job's `batch` (or `nextBatch` while it runs). */
  readonly item: unknown;
  /** The job runs this long after the latest call... */
  readonly quietMs: number;
  /** ...but never later than this after the first call of the batch. */
  readonly maxWaitMs: number;
  readonly maxAttempts?: number;
  readonly priority?: number;
  /** The clock. Tests inject it. */
  readonly now?: Date;
}

export interface IDebouncedJobResult {
  readonly jobId: string;
  /** When it will run (unchanged while it is running: the call waits for the next run). */
  readonly scheduledFor: Date;
  /** The job is running now; this call is kept and the job runs once more after it. */
  readonly isQueuedBehindRun: boolean;
  /** The job's data after the merge, including fields the job's own runs keep there. */
  readonly data: Record<string, unknown>;
}

/** Mongo's error code for "a document with this unique key is already there". */
const DUPLICATE_KEY = 11000;

function isDuplicateKey(error: unknown): boolean {
  return error instanceof MongoServerError && error.code === DUPLICATE_KEY;
}

/** `{ $min: [last + quiet, first + maxWait] }` over the document's own fields. */
function debouncedDueTime(firstField: string, quietMs: unknown, maxWaitMs: unknown): Document {
  return {
    $min: [{ $add: ['$lastQueuedAt', quietMs] }, { $add: [firstField, maxWaitMs] }],
  };
}

export interface IQueueStats {
  readonly pending: number;
  readonly processing: number;
  readonly completed: number;
  readonly failed: number;
}

export interface ITypedQueueStats extends IQueueStats {
  /** Average processing duration in ms (from recent completed jobs). */
  readonly avgDurationMs: number;
}

export interface IGetNextJobOptions {
  /** When set, only claim jobs of this type (e.g. 'notify', 'sync'). */
  readonly type?: string;
  /** The clock. Tests inject it. */
  readonly now?: Date;
}

export interface IResetStalledJobsOptions {
  /** Only jobs of this type. */
  readonly type?: string;
  /** Locked longer ago than this counts as stalled. Default 5 minutes. */
  readonly olderThanMs?: number;
  /** The clock. Tests inject it. */
  readonly now?: Date;
}

/**
 * MongoDB-based job queue implementation.
 * Provides atomic job claiming, retry logic, and stalled job detection.
 */
export class MongoQueue {
  private readonly _jobs: Collection<IJob>;
  private readonly _workerId: string;
  /** Settles once the one-job-per-key index exists (or could not be made: logged). */
  private readonly _dedupeIndexReady: Promise<void>;

  constructor(db: Db) {
    this._jobs = db.collection<IJob>('jobs');
    this._workerId = `worker-${process.pid}-${Date.now()}-${new MongoObjectId().toHexString()}`;

    // Ensure indexes exist (non-blocking)
    this._ensureIndexes().catch((error: unknown) => {
      logger.error({ err: error }, 'failed to create queue indexes');
    });
    // A debounced job's key is unique among jobs that have one, so two API instances that
    // queue the same account's job at the same moment end up with one job, not two.
    this._dedupeIndexReady = Promise.resolve(
      this._jobs.createIndex(
        { dedupeKey: 1 },
        {
          name: 'dedupeKey_unique',
          unique: true,
          partialFilterExpression: { dedupeKey: { $exists: true } },
        }
      )
    )
      .then(() => undefined)
      .catch((error: unknown) => {
        logger.error({ err: error }, 'failed to create the debounced-job index');
      });
  }

  /** This queue instance's lock owner id (what `lockedBy` holds for jobs it claimed). */
  public get workerId(): string {
    return this._workerId;
  }

  /**
   * Add a job to the queue.
   *
   * @param type - Job type (e.g., 'notify', 'scrape')
   * @param name - Job name (e.g., 'deliver-notification')
   * @param data - Job data payload
   * @param options - Job options (priority, delay, maxAttempts)
   * @returns Job ID
   */
  public async add(
    type: string,
    name: string,
    data: Record<string, unknown>,
    options: IJobOptions = {}
  ): Promise<string> {
    const scheduledFor =
      options.scheduledFor ?? (options.delay ? new Date(Date.now() + options.delay) : new Date());

    const result = await this._jobs.insertOne({
      type,
      name,
      data,
      scheduledFor,
      priority: options.priority ?? 10,
      status: 'pending',
      attempts: 0,
      maxAttempts: options.maxAttempts ?? 5,
      createdAt: new Date(),
      updatedAt: new Date(),
    } as IJob);

    return result.insertedId.toString();
  }

  /**
   * Claim and return next job to process (atomic operation).
   * Only returns jobs that are scheduled for now or earlier.
   * When options.type is set, only claims jobs of that type.
   *
   * @param options - Optional filter: type (e.g. 'notify', 'sync')
   * @returns Next job or null if none available
   */
  public async getNextJob(options?: IGetNextJobOptions): Promise<IJob | null> {
    const now = options?.now ?? new Date();
    const filter: Record<string, unknown> = {
      status: 'pending',
      scheduledFor: { $lte: now },
    };
    if (options?.type != null) {
      filter['type'] = options.type;
    }

    const result = await this._jobs.findOneAndUpdate(
      filter,
      {
        $set: {
          status: 'processing',
          lockedAt: now,
          lockedBy: this._workerId,
          processingStartedAt: now,
          updatedAt: now,
        },
      },
      {
        sort: {
          priority: 1,
          scheduledFor: 1,
        },
        returnDocument: 'after',
      }
    );

    if (!result) return null;

    // MongoDB driver can return either:
    // - ModifyResult<T> (with .value) when includeResultMetadata=true
    // - WithId<T> | null (document directly) when includeResultMetadata=false
    const asAny = result as unknown as { value?: IJob | null };
    if ('value' in asAny) {
      return (asAny.value ?? null) as IJob | null;
    }

    return result as unknown as IJob;
  }

  /**
   * Mark job as completed.
   *
   * @param jobId - Job ID to complete
   */
  public async complete(jobId: string): Promise<void> {
    await this._jobs.updateOne(
      { _id: new MongoObjectId(jobId) },
      {
        $set: {
          status: 'completed',
          completedAt: new Date(),
          updatedAt: new Date(),
        },
        $unset: {
          lockedAt: '',
          lockedBy: '',
        },
      }
    );
  }

  /**
   * Mark job as failed and retry or move to failed.
   *
   * @param jobId - Job ID to fail
   * @param error - Error that caused failure
   */
  public async fail(jobId: string, error: Error): Promise<void> {
    const job = await this._jobs.findOne({ _id: new MongoObjectId(jobId) });

    if (!job) {
      throw new Error(`Job ${jobId} not found`);
    }

    const attempts = job.attempts + 1;
    const objectId = new MongoObjectId(jobId);

    if (attempts >= job.maxAttempts) {
      await this._jobs.updateOne(
        { _id: objectId },
        {
          $set: {
            status: 'failed',
            attempts,
            lastError: error.message,
            failedAt: new Date(),
            updatedAt: new Date(),
          },
          $unset: {
            lockedAt: '',
            lockedBy: '',
          },
        }
      );
      // Terminal failure: retries exhausted. Make it visible beyond the
      // jobs collection.
      logger.error(
        { err: error, jobId, jobType: job.type, jobName: job.name, attempts },
        'job permanently failed'
      );
      getErrorReporter().captureException(error, {
        jobId,
        jobType: job.type,
        jobName: job.name,
        attempts,
      });
    } else {
      const delay = Math.pow(2, attempts) * 2000;

      await this._jobs.updateOne(
        { _id: objectId },
        {
          $set: {
            status: 'pending',
            attempts,
            lastError: error.message,
            scheduledFor: new Date(Date.now() + delay),
            updatedAt: new Date(),
          },
          $unset: {
            lockedAt: '',
            lockedBy: '',
            processingStartedAt: '',
          },
        }
      );
    }
  }

  /**
   * Detect and reset stalled jobs (jobs locked but not processed).
   *
   * @returns Number of stalled jobs reset
   */
  public async resetStalledJobs(options: IResetStalledJobsOptions = {}): Promise<number> {
    const nowMs = (options.now ?? new Date()).getTime();
    const stalledThreshold = new Date(nowMs - (options.olderThanMs ?? 300000));

    const result = await this._jobs.updateMany(
      {
        status: 'processing',
        lockedAt: { $lt: stalledThreshold },
        ...(options.type !== undefined ? { type: options.type } : {}),
      },
      {
        $set: {
          status: 'pending',
          updatedAt: new Date(),
        },
        $unset: {
          lockedAt: '',
          lockedBy: '',
          processingStartedAt: '',
        },
        $inc: {
          attempts: 1,
        },
      }
    );

    return result.modifiedCount;
  }

  /**
   * Queue a job that runs once calls for its key have gone quiet: `quietMs` after the latest
   * call, but never later than `maxWaitMs` after the first call of the batch (so a stream of
   * calls cannot put it off for ever). One atomic upsert on the key:
   *
   * - no job, or the last one finished: a new batch starts with this call;
   * - waiting: this call joins the batch and the job is put back to `now + quietMs` (capped);
   * - running: this call is kept in `nextBatch`, and the job runs once more after this run
   *   (`completeDebounced`), so nothing that lands mid-run is missed and two runs for one key
   *   never overlap.
   *
   * A job that failed for good keeps its batch, so the next call runs it with its items.
   */
  public async addDebounced(params: IDebouncedJobParams): Promise<IDebouncedJobResult> {
    await this._dedupeIndexReady;
    try {
      return await this._upsertDebounced(params);
    } catch (error) {
      // Two callers inserted the key's first job at once: the loser now finds the winner's.
      if (!isDuplicateKey(error)) throw error;
      return this._upsertDebounced(params);
    }
  }

  private async _upsertDebounced(params: IDebouncedJobParams): Promise<IDebouncedJobResult> {
    const now = params.now ?? new Date();
    const isRunning = { $eq: ['$_state', 'running'] };
    const isWaiting = { $eq: ['$_state', 'waiting'] };
    const isFresh = { $eq: ['$_state', 'fresh'] };
    const item = { $literal: [params.item] };
    const pipeline: Document[] = [
      {
        $set: {
          _state: {
            $switch: {
              branches: [
                { case: { $eq: ['$status', 'processing'] }, then: 'running' },
                { case: { $eq: ['$status', 'pending'] }, then: 'waiting' },
              ],
              default: 'fresh',
            },
          },
        },
      },
      {
        $set: {
          type: params.type,
          name: params.name,
          data: { $mergeObjects: [{ $ifNull: ['$data', {}] }, { $literal: params.data }] },
          priority: { $ifNull: ['$priority', params.priority ?? 10] },
          maxAttempts: params.maxAttempts ?? 5,
          debounce: { $literal: { quietMs: params.quietMs, maxWaitMs: params.maxWaitMs } },
          createdAt: { $ifNull: ['$createdAt', now] },
          updatedAt: now,
          lastQueuedAt: now,
          status: { $cond: [isRunning, 'processing', 'pending'] },
          attempts: { $cond: [isFresh, 0, '$attempts'] },
          firstQueuedAt: { $cond: [isFresh, now, '$firstQueuedAt'] },
          batch: {
            $switch: {
              branches: [
                { case: isRunning, then: '$batch' },
                {
                  case: isWaiting,
                  then: { $concatArrays: [{ $ifNull: ['$batch', []] }, item] },
                },
              ],
              // Fresh: a failed job's unprocessed items stay; a finished job's batch is done.
              default: {
                $concatArrays: [
                  { $cond: [{ $eq: ['$status', 'failed'] }, { $ifNull: ['$batch', []] }, []] },
                  { $ifNull: ['$nextBatch', []] },
                  item,
                ],
              },
            },
          },
          nextBatch: {
            $cond: [
              isRunning,
              { $concatArrays: [{ $ifNull: ['$nextBatch', []] }, item] },
              '$$REMOVE',
            ],
          },
          nextFirstQueuedAt: {
            $cond: [isRunning, { $ifNull: ['$nextFirstQueuedAt', now] }, '$$REMOVE'],
          },
          completedAt: '$$REMOVE',
          failedAt: '$$REMOVE',
        },
      },
      {
        $set: {
          scheduledFor: {
            $cond: [
              isRunning,
              '$scheduledFor',
              debouncedDueTime('$firstQueuedAt', params.quietMs, params.maxWaitMs),
            ],
          },
        },
      },
      { $unset: ['_state'] },
    ];
    const doc = await this._jobs.findOneAndUpdate({ dedupeKey: params.key }, pipeline, {
      upsert: true,
      returnDocument: 'after',
      includeResultMetadata: false,
    });
    if (doc === null) {
      throw new Error('debounced job upsert returned no document');
    }
    return {
      jobId: doc._id.toString(),
      scheduledFor: doc.scheduledFor,
      isQueuedBehindRun: doc.status === 'processing',
      data: doc.data,
    };
  }

  /**
   * Finish a debounced job this queue instance is running. When calls came in while it ran
   * (`nextBatch`), it goes back to waiting with those calls as its batch and runs again once
   * they have gone quiet (or right away, when that time has passed). Returns false when this
   * instance no longer holds the job (it was taken back as stalled).
   */
  public async completeDebounced(jobId: string, now: Date = new Date()): Promise<boolean> {
    const isRerun = '$_rerun';
    const doc = await this._jobs.findOneAndUpdate(
      { _id: new MongoObjectId(jobId), status: 'processing', lockedBy: this._workerId },
      [
        { $set: { _rerun: { $gt: [{ $size: { $ifNull: ['$nextBatch', []] } }, 0] } } },
        {
          $set: {
            status: { $cond: [isRerun, 'pending', 'completed'] },
            batch: { $cond: [isRerun, '$nextBatch', []] },
            firstQueuedAt: { $cond: [isRerun, '$nextFirstQueuedAt', '$firstQueuedAt'] },
            attempts: { $cond: [isRerun, 0, '$attempts'] },
            completedAt: { $cond: [isRerun, '$$REMOVE', now] },
            updatedAt: now,
            lockedAt: '$$REMOVE',
            lockedBy: '$$REMOVE',
            processingStartedAt: '$$REMOVE',
            nextBatch: '$$REMOVE',
            nextFirstQueuedAt: '$$REMOVE',
            lastError: '$$REMOVE',
          },
        },
        {
          $set: {
            scheduledFor: {
              $cond: [
                isRerun,
                debouncedDueTime(
                  '$firstQueuedAt',
                  { $ifNull: ['$debounce.quietMs', 0] },
                  { $ifNull: ['$debounce.maxWaitMs', 0] }
                ),
                '$scheduledFor',
              ],
            },
          },
        },
        { $unset: ['_rerun'] },
      ],
      { returnDocument: 'after', includeResultMetadata: false }
    );
    return doc !== null;
  }

  /**
   * A debounced job's run failed: try again with backoff, or give up after `maxAttempts`
   * (the batch is kept either way; calls that came mid-run join it).
   */
  public async failDebounced(
    jobId: string,
    error: Error,
    now: Date = new Date()
  ): Promise<boolean> {
    const job = await this._jobs.findOne({
      _id: new MongoObjectId(jobId),
      status: 'processing',
      lockedBy: this._workerId,
    });
    if (job === null) return false;
    const attempts = job.attempts + 1;
    const isFinal = attempts >= job.maxAttempts;
    const batch = [...(job.batch ?? []), ...(job.nextBatch ?? [])];
    const result = await this._jobs.updateOne(
      { _id: job._id, status: 'processing', lockedBy: this._workerId },
      {
        $set: {
          status: isFinal ? 'failed' : 'pending',
          attempts,
          lastError: error.message,
          batch,
          updatedAt: now,
          ...(isFinal
            ? { failedAt: now }
            : { scheduledFor: new Date(now.getTime() + Math.pow(2, attempts) * 2000) }),
        },
        $unset: {
          lockedAt: '',
          lockedBy: '',
          processingStartedAt: '',
          nextBatch: '',
          nextFirstQueuedAt: '',
        },
      }
    );
    if (isFinal) {
      logger.error(
        { err: error, jobId, jobType: job.type, jobName: job.name, attempts },
        'job permanently failed'
      );
      getErrorReporter().captureException(error, {
        jobId,
        jobType: job.type,
        jobName: job.name,
        attempts,
      });
    }
    return result.modifiedCount > 0;
  }

  /**
   * Keep a running job's lock fresh, so `resetStalledJobs` does not hand a long run to another
   * instance. False when this instance no longer holds it.
   */
  public async touch(jobId: string, now: Date = new Date()): Promise<boolean> {
    const result = await this._jobs.updateOne(
      { _id: new MongoObjectId(jobId), status: 'processing', lockedBy: this._workerId },
      { $set: { lockedAt: now, updatedAt: now } }
    );
    return result.matchedCount > 0;
  }

  /** Set fields of a job's `data` (e.g. what a run wants the next call or run to see). */
  public async setJobData(jobId: string, fields: Record<string, unknown>): Promise<void> {
    const set: Record<string, unknown> = {};
    for (const [field, value] of Object.entries(fields)) {
      set[`data.${field}`] = value;
    }
    if (Object.keys(set).length === 0) return;
    await this._jobs.updateOne({ _id: new MongoObjectId(jobId) }, { $set: set });
  }

  /** The debounced job for a key, in whatever state it is. */
  public async findDebounced(key: string): Promise<IJob | null> {
    return this._jobs.findOne({ dedupeKey: key });
  }

  /**
   * Get queue statistics.
   *
   * @returns Queue statistics by status
   */
  public async getStats(): Promise<IQueueStats> {
    const stats = await this._jobs
      .aggregate([
        {
          $group: {
            _id: '$status',
            count: { $sum: 1 },
          },
        },
      ])
      .toArray();

    const statsMap = new Map(
      stats.map((s: Document) => [s['_id'] as string, s['count'] as number])
    );

    return {
      pending: statsMap.get('pending') ?? 0,
      processing: statsMap.get('processing') ?? 0,
      completed: statsMap.get('completed') ?? 0,
      failed: statsMap.get('failed') ?? 0,
    };
  }

  /**
   * Get queue statistics filtered by job type, plus average duration.
   */
  public async getStatsByType(type: string): Promise<ITypedQueueStats> {
    const [statusCounts, durationResult] = await Promise.all([
      this._jobs
        .aggregate([{ $match: { type } }, { $group: { _id: '$status', count: { $sum: 1 } } }])
        .toArray(),
      this._jobs
        .aggregate([
          {
            $match: {
              type,
              status: 'completed',
              processingStartedAt: { $exists: true },
              completedAt: { $gte: new Date(Date.now() - 24 * 60 * 60_000) },
            },
          },
          {
            $project: {
              duration: { $subtract: ['$completedAt', '$processingStartedAt'] },
            },
          },
          { $group: { _id: null, avg: { $avg: '$duration' } } },
        ])
        .toArray(),
    ]);

    const map = new Map(
      statusCounts.map((s: Document) => [s['_id'] as string, s['count'] as number])
    );

    return {
      pending: map.get('pending') ?? 0,
      processing: map.get('processing') ?? 0,
      completed: map.get('completed') ?? 0,
      failed: map.get('failed') ?? 0,
      avgDurationMs: Math.round((durationResult[0]?.['avg'] as number) ?? 60_000),
    };
  }

  /**
   * Get the position of a specific job in the pending queue.
   * Returns 0 if the job is already processing, -1 if not found/completed/failed.
   */
  public async getJobPosition(jobId: string): Promise<number> {
    const job = await this._jobs.findOne({ _id: new MongoObjectId(jobId) });
    if (!job) return -1;
    if (job.status === 'processing') return 0;
    if (job.status !== 'pending') return -1;

    // Count how many pending jobs are ahead (higher priority or earlier scheduled)
    const ahead = await this._jobs.countDocuments({
      status: 'pending',
      type: job.type,
      $or: [
        { priority: { $lt: job.priority } },
        {
          priority: job.priority,
          scheduledFor: { $lt: job.scheduledFor },
        },
        {
          priority: job.priority,
          scheduledFor: job.scheduledFor,
          _id: { $lt: job._id },
        },
      ],
    });

    return ahead + 1;
  }

  /**
   * Cancel a job by notification ID.
   * Only cancels pending jobs (not processing or completed).
   *
   * @param notificationId - Notification ID to cancel
   * @returns True if job was found and cancelled, false otherwise
   */
  public async cancel(notificationId: string): Promise<boolean> {
    const result = await this._jobs.deleteOne({
      status: 'pending',
      'data.notificationId': notificationId,
    });

    return result.deletedCount > 0;
  }

  /**
   * Clean up old completed jobs.
   *
   * @param olderThanHours - Delete jobs older than this many hours
   * @returns Number of jobs deleted
   */
  public async cleanup(olderThanHours: number = 24): Promise<number> {
    const threshold = new Date(Date.now() - olderThanHours * 60 * 60 * 1000);

    const result = await this._jobs.deleteMany({
      status: 'completed',
      completedAt: { $lt: threshold },
    });

    return result.deletedCount;
  }

  /**
   * Ensure required indexes exist for performance.
   */
  private async _ensureIndexes(): Promise<void> {
    await this._jobs.createIndex({ status: 1, priority: 1, scheduledFor: 1 });
    await this._jobs.createIndex({ status: 1, lockedAt: 1 });
    await this._jobs.createIndex({ type: 1, status: 1 });

    await this._jobs.createIndex({ completedAt: 1 }, { expireAfterSeconds: 86400 });
  }
}
