import { MongoQueue, type IJob } from '../../queue/MongoQueue';
import { NotificationService, type IResolvedRecipient } from '../../service/NotificationService';
import {
  Alert,
  AlertType,
  NotificationChannel,
  getErrorReporter,
  type INotificationPayload,
} from '@scholaracle/contracts';
import { logger } from '../../logger';
import type { MessageRecorder } from '../../messages/messageRecord';
import { SmsNotSentError } from '../../sms/GuardedSmsSender';

/** The channels a person's message history keeps. */
const RECORDED_CHANNELS: ReadonlySet<string> = new Set([
  NotificationChannel.EMAIL,
  NotificationChannel.SMS,
  NotificationChannel.PUSH,
]);

function recordedChannel(
  channel: NotificationChannel | undefined
): 'email' | 'sms' | 'push' | null {
  return channel !== undefined && RECORDED_CHANNELS.has(channel)
    ? (channel as 'email' | 'sms' | 'push')
    : null;
}

/** Why an attempt broke, as a code: what an error says can name the recipient. */
function failureCodeOf(error: unknown): string {
  if (error instanceof SmsNotSentError) return error.reason;
  return 'send_failed';
}

/** @deprecated Use resolveAllAlertRecipients. Resolved parent email/phone for delivery. */
export interface IResolvedRecipients {
  parentEmail?: string;
  parentPhone?: string;
}

export interface INotificationWorkerConfig {
  readonly pollIntervalMs?: number;
  readonly concurrency?: number;
  /** Resolve all alert recipients for a student (owner + accepted contacts). When set, worker calls this and passes array to processAlert. */
  readonly resolveAllAlertRecipients?: (
    studentId: string
  ) => Promise<readonly IResolvedRecipient[]>;
  /** @deprecated Use resolveAllAlertRecipients. Resolve parent userId to email/phone for delivery. */
  readonly resolveParentRecipients?: (userId: string) => Promise<IResolvedRecipients>;
  /** When set, the worker also claims `guidance` jobs and re-checks LMS status at send time. */
  readonly processGuidanceJob?: (job: IJob) => Promise<void>;
  /**
   * Keeps each delivered or failed message in its recipient's history: one row per deliver
   * job, written once it is settled (delivered, refused, or out of attempts). A delivery that
   * keeps its own row (texts) says so in its result, and is not written again.
   */
  readonly messageRecorder?: MessageRecorder;
}

/**
 * Worker that processes notification jobs from MongoDB queue.
 * Polls for jobs and processes them using NotificationService.
 */
export class NotificationWorker {
  private readonly _queue: MongoQueue;
  private readonly _notificationService: NotificationService;
  private readonly _pollIntervalMs: number;
  private readonly _concurrency: number;
  private readonly _resolveAllAlertRecipients?: (
    studentId: string
  ) => Promise<readonly IResolvedRecipient[]>;
  private readonly _resolveParentRecipients?: (userId: string) => Promise<IResolvedRecipients>;
  private readonly _processGuidanceJob?: (job: IJob) => Promise<void>;
  private readonly _messageRecorder?: MessageRecorder;
  private _running = false;
  private _activeJobs = 0;
  private _notifyLoopPromise?: Promise<void>;
  private _deliverLoopPromise?: Promise<void>;
  private _guidanceLoopPromise?: Promise<void>;

  constructor(
    queue: MongoQueue,
    notificationService: NotificationService,
    config: INotificationWorkerConfig = {}
  ) {
    this._queue = queue;
    this._notificationService = notificationService;
    this._pollIntervalMs = config.pollIntervalMs ?? 1000;
    this._concurrency = config.concurrency ?? 10;
    this._resolveAllAlertRecipients = config.resolveAllAlertRecipients;
    this._resolveParentRecipients = config.resolveParentRecipients;
    this._processGuidanceJob = config.processGuidanceJob;
    this._messageRecorder = config.messageRecorder;
  }

  /**
   * Start processing jobs from the queue.
   * Runs two loops: one for notify (generate + enqueue deliver), one for deliver (route only).
   */
  public start(): void {
    if (this._running) {
      return;
    }
    this._running = true;
    this._notifyLoopPromise = this._processLoop('notify');
    this._deliverLoopPromise = this._processLoop('deliver');
    if (this._processGuidanceJob) {
      this._guidanceLoopPromise = this._processLoop('guidance');
    }
  }

  /**
   * Stop processing jobs.
   * Waits for active jobs to complete before stopping.
   */
  public async stop(): Promise<void> {
    if (!this._running) {
      return;
    }

    this._running = false;

    // Wait for active jobs to complete
    while (this._activeJobs > 0) {
      await this._sleep(100);
    }

    if (this._notifyLoopPromise) await this._notifyLoopPromise;
    if (this._deliverLoopPromise) await this._deliverLoopPromise;
    if (this._guidanceLoopPromise) await this._guidanceLoopPromise;
  }

  /**
   * Process a single job (notify or deliver).
   *
   * @param job - The job to process
   */
  public async processJob(job: IJob): Promise<void> {
    if (job.type === 'deliver') {
      await this._processDeliverJob(job);
      return;
    }
    if (job.type === 'guidance') {
      await this._processGuidanceJobInternal(job);
      return;
    }
    await this._processNotifyJob(job);
  }

  private async _processNotifyJob(job: IJob): Promise<void> {
    try {
      const alertData = job.data['alert'] as {
        studentId: string;
        type: string;
        severity: string;
        relatedData: Record<string, unknown>;
        userId?: string;
      };

      if (!alertData) {
        throw new Error('Job data missing alert');
      }

      const alert = new Alert({
        studentId: alertData.studentId,
        type: alertData.type as AlertType,
        severity: alertData.severity,
        relatedData: alertData.relatedData,
        ...(alertData.userId != null && { userId: alertData.userId }),
      });

      let resolved: readonly IResolvedRecipient[] | undefined;
      if (this._resolveAllAlertRecipients) {
        try {
          resolved = await this._resolveAllAlertRecipients(alert.studentId);
        } catch (err) {
          logger.error({ err, job: 'notification-worker' }, 'failed to resolve alert recipients');
        }
      } else if (this._resolveParentRecipients) {
        const parentUserId = (alert as Alert & { userId?: string }).userId;
        if (parentUserId) {
          try {
            const one = await this._resolveParentRecipients(parentUserId);
            resolved = one.parentEmail || one.parentPhone ? [one] : undefined;
          } catch (err) {
            logger.error(
              { err, job: 'notification-worker' },
              'failed to resolve parent recipients'
            );
          }
        }
      }

      try {
        await this._notificationService.processAlertEnqueueDeliver(alert, this._queue, resolved);
      } catch (enqueueError) {
        const msg = (enqueueError as Error).message ?? '';
        if (msg.includes('processAlertEnqueueDeliver requires agent-based')) {
          await this._notificationService.processAlert(alert, resolved);
        } else {
          throw enqueueError;
        }
      }
      await this._queue.complete(job._id.toString());
    } catch (error) {
      await this._queue.fail(job._id.toString(), error as Error);
    }
  }

  /**
   * Deliver one message by one channel. It ends in one of three ways:
   * - delivered: the job is completed;
   * - it could not go out at all (no phone, no address, no service for the channel): logged
   *   and completed, because trying again would end the same way;
   * - the attempt failed: logged and handed back to the queue, which retries it.
   */
  private async _processDeliverJob(job: IJob): Promise<void> {
    const jobId = job._id.toString();
    const channel = job.data['channel'] as NotificationChannel | undefined;
    const payload = job.data['notificationPayload'] as INotificationPayload | undefined;
    try {
      if (!payload || channel == null) {
        throw new Error('Deliver job missing notificationPayload or channel');
      }
      const result = await this._notificationService.deliverOne(payload, channel);
      if (!result.success) {
        logger.warn(
          {
            job: 'notification-worker',
            jobId,
            channel,
            reason: result.error ?? 'no reason given',
          },
          'notification not delivered'
        );
      }
      const recorded = recordedChannel(channel);
      if (this._messageRecorder && recorded !== null && result.recorded !== true) {
        await this._messageRecorder.recordDelivery(payload, recorded, result);
      }
      await this._queue.complete(jobId);
    } catch (error) {
      // The last attempt: nothing tries again, so the history says it failed. An attempt
      // that broke has no row yet (a text the gate refused for good comes back as a result).
      const recorded = recordedChannel(channel);
      if (
        this._messageRecorder &&
        payload &&
        recorded !== null &&
        job.attempts + 1 >= job.maxAttempts
      ) {
        await this._messageRecorder.recordDelivery(payload, recorded, {
          success: false,
          error: failureCodeOf(error),
        });
      }
      // What the error says can name the recipient: log its kind, not its text.
      logger.warn(
        {
          job: 'notification-worker',
          jobId,
          channel,
          error: error instanceof Error ? error.name : 'unknown',
          attempt: job.attempts + 1,
          of: job.maxAttempts,
        },
        'notification delivery failed'
      );
      await this._queue.fail(jobId, error as Error);
    }
  }

  private async _processGuidanceJobInternal(job: IJob): Promise<void> {
    try {
      if (!this._processGuidanceJob) {
        throw new Error('Guidance job received but no processGuidanceJob handler is configured');
      }
      await this._processGuidanceJob(job);
      await this._queue.complete(job._id.toString());
    } catch (error) {
      await this._queue.fail(job._id.toString(), error as Error);
    }
  }

  /**
   * Main processing loop for a single job type.
   */
  private async _processLoop(jobType: 'notify' | 'deliver' | 'guidance'): Promise<void> {
    while (this._running) {
      try {
        if (this._activeJobs >= this._concurrency) {
          await this._sleep(this._pollIntervalMs);
          continue;
        }

        const job = await this._queue.getNextJob({ type: jobType });
        if (!job) {
          await this._sleep(this._pollIntervalMs);
          continue;
        }

        this._activeJobs++;
        this.processJob(job)
          .catch((error: unknown) => {
            logger.error(
              { err: error, jobId: job._id.toString(), job: 'notification-worker' },
              'job processing failed'
            );
            getErrorReporter().captureException(error, {
              jobId: job._id.toString(),
              job: 'notification-worker',
            });
          })
          .finally(() => {
            this._activeJobs--;
          });
      } catch (error) {
        logger.error({ err: error, job: 'notification-worker' }, 'processing loop error');
        await this._sleep(this._pollIntervalMs * 2);
      }
    }
  }

  /**
   * Sleep for specified milliseconds.
   *
   * @param ms - Milliseconds to sleep
   */
  private _sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
