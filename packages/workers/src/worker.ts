import { createServer } from 'http';
import { MongoClient, ObjectId, type Db } from 'mongodb';
import {
  MongoQueue,
  NotificationWorker,
  NotificationService,
  resolveAllAlertRecipients,
  type INotificationServiceSmsDigestOptions,
  type INotificationServiceEmailDigestOptions,
  EmailNotificationAgent,
  ParentEmailNotificationAgent,
  DeliveryRouter,
  DigestInsightService,
  GlanceInsightService,
  LlmClient,
  resolveLlmConfig,
  createMongoGuidanceProcessor,
  createReminderSink,
  MessageRecorder,
} from '@scholaracle/agents';
import {
  CommunicationLogRepository,
  UserRepository,
  NotificationDecisionRepository,
  SmsDigestPendingRepository,
  EmailDigestPendingRepository,
  type IEmailDigestPendingItem,
} from '@scholaracle/database';
import { flushEmailDigests } from './digest/digest-flush';
import { TextSummaryFlusher } from './digest/text-summary-flush';
import { flushGlanceEmails } from './glance/glance-flush';
import { MissingWorkEscalator } from '@scholaracle/agents';
import { ShortLinkService } from '@scholaracle/database';
import { EmailDelivery, SendGridTransport, SmtpTransport } from '@scholaracle/agents';
import type { IEmailTransport } from '@scholaracle/agents';
import {
  createSmsStack,
  createTextNotBeforeLookup,
  describeSmsStack,
  type ISmsStack,
} from '@scholaracle/agents';
import { PushDelivery, ExpoPushDelivery } from '@scholaracle/agents';
import { InAppDelivery } from '@scholaracle/agents';
import sgMail from '@sendgrid/mail';
import nodemailer from 'nodemailer';
import type { MailService } from '@sendgrid/mail';
import { SyncStalenessMonitor, buildSyncStalenessConfigFromEnv } from './sync-staleness-monitor';
import { logger } from './logger';
import { initSentry } from './sentry';
import { safeInterval } from './utils/safeInterval';
import { installProcessHandlers } from './utils/processHandlers';
import { abandonStaleStartedRuns } from './abandonStaleIngestRuns';
import { startRepairNightlySchedule } from './repair-nightly/scheduleRepairNightly';
import { startWeeklyReviewSchedule } from './weekly-review/scheduleWeeklyReview';

export interface IWorkerConfig {
  readonly mongodbUri?: string;
  readonly sendGridApiKey?: string;
  readonly sendGridFromEmail?: string;
  readonly sendGridFromName?: string;
  readonly firebaseProjectId?: string;
  readonly pollIntervalMs?: number;
  readonly concurrency?: number;
}

/**
 * Get SendGrid configuration from config or environment.
 *
 * @param config - Worker configuration
 * @returns SendGrid configuration
 */
function getSendGridConfig(config: IWorkerConfig): {
  readonly apiKey: string;
  readonly fromEmail: string;
  readonly fromName: string;
} {
  return {
    apiKey: config.sendGridApiKey ?? process.env['SENDGRID_API_KEY'] ?? '',
    fromEmail:
      config.sendGridFromEmail ??
      process.env['SENDGRID_FROM_EMAIL'] ??
      'notifications@scholarmancy.com',
    fromName: config.sendGridFromName ?? process.env['SENDGRID_FROM_NAME'] ?? 'Scholarmancy',
  };
}

function smsWebOrigin(): string {
  return (
    process.env['BASE_URL'] ||
    process.env['WEB_URL'] ||
    process.env['NEXT_PUBLIC_APP_URL'] ||
    'https://scholarmancy.com'
  );
}

/**
 * Create email transport from config (SendGrid or SMTP).
 */
function getEmailTransport(config: IWorkerConfig): IEmailTransport {
  const sendGridConfig = getSendGridConfig(config);
  const smtpHost = process.env['SMTP_HOST'];
  return smtpHost
    ? new SmtpTransport(
        {
          host: smtpHost,
          port: Number(process.env['SMTP_PORT'] ?? 1025),
        },
        nodemailer.createTransport({
          host: smtpHost,
          port: Number(process.env['SMTP_PORT'] ?? 1025),
          secure: false,
        })
      )
    : new SendGridTransport(
        sendGridConfig.apiKey,
        sgMail as unknown as MailService,
        process.env['SENDGRID_BASE_URL']
      );
}

/**
 * Initialize notification service with delivery services.
 * When database is provided, wires SMS and email digest (batch alerts into one daily message per user).
 *
 * @param config - Worker configuration
 * @param database - Optional DB for digest preference and pending queue
 * @param emailTransport - Optional shared email transport (for digest flush); when not provided, created internally
 * @param smsStack - The process's one SMS stack, or null when texts are off
 * @returns Notification service instance
 */
export function initializeNotificationService(
  config: IWorkerConfig,
  database?: Db,
  emailTransport?: IEmailTransport,
  smsStack: ISmsStack | null = null
): NotificationService {
  const sendGridConfig = getSendGridConfig(config);

  const transport: IEmailTransport = emailTransport ?? getEmailTransport(config);

  const dashboardBaseUrl =
    process.env['BASE_URL'] ?? process.env['WEB_URL'] ?? process.env['NEXT_PUBLIC_APP_URL'] ?? '';
  const emailDelivery = new EmailDelivery(
    {
      fromEmail: sendGridConfig.fromEmail,
      fromName: sendGridConfig.fromName,
      ...(dashboardBaseUrl && { dashboardBaseUrl }),
    },
    transport
  );
  const firebaseProjectId = config.firebaseProjectId ?? 'default';
  const pushDelivery = new PushDelivery({ projectId: firebaseProjectId });

  // Expo push (APNs/FCM via Expo) when users have registered tokens on user.devices
  const expoPushDelivery =
    database != null
      ? new ExpoPushDelivery({
          tokenStore: {
            getTokens: async (userId: string): Promise<readonly string[]> => {
              const repo = new UserRepository(database);
              let user = ObjectId.isValid(userId) ? await repo.findById(userId) : null;
              if (!user) {
                user = await repo.findByStudentId(userId);
              }
              if (!user) {
                user = await repo.findByEmail(userId);
              }
              return (user?.devices ?? [])
                .map((d) => d.pushToken)
                .filter((t): t is string => typeof t === 'string' && t.length > 0);
            },
          },
        })
      : null;

  const inAppDelivery = new InAppDelivery();

  const deliveryRouter = new DeliveryRouter([
    emailDelivery,
    ...(smsStack ? [smsStack.smsDelivery] : []),
    ...(expoPushDelivery ? [expoPushDelivery] : []),
    pushDelivery,
    inAppDelivery,
  ]);

  const agents = [new EmailNotificationAgent(), new ParentEmailNotificationAgent()];

  const dashboardBaseUrlForDigest = dashboardBaseUrl;

  let smsDigestOptions: INotificationServiceSmsDigestOptions | undefined;
  let emailDigestOptions: INotificationServiceEmailDigestOptions | undefined;
  if (database) {
    const userRepo = new UserRepository(database);
    const smsDigestRepo = new SmsDigestPendingRepository(database);
    const emailDigestRepo = new EmailDigestPendingRepository(database);
    const quietHoursLookup = createTextNotBeforeLookup(database);
    smsDigestOptions = {
      getSmsDigestPreference: async (
        userId: string
      ): Promise<{ enabled: true; time?: string } | null> => {
        const user = await userRepo.findById(userId);
        const daily = user?.preferences?.notifications?.digestSchedule?.daily?.enabled === true;
        if (!daily) return null;
        return {
          enabled: true,
          time: user.preferences?.notifications?.digestSchedule?.daily?.time,
        };
      },
      enqueueSmsForDigest: async (
        userId: string,
        phone: string,
        subject: string,
        body: string,
        studentId?: string
      ): Promise<void> => {
        await smsDigestRepo.add({
          userId,
          phone,
          subject,
          body,
          ...(studentId ? { studentId } : {}),
          createdAt: new Date(),
        });
      },
      // A text that goes at once still waits until the person's quiet hours end.
      getTextNotBefore: quietHoursLookup,
    };
    emailDigestOptions = {
      getEmailDigestPreference: async (
        userId: string
      ): Promise<{
        enabled: true;
        time?: string;
        frequency: 'minimal' | 'balanced' | 'proactive';
      } | null> => {
        const user = await userRepo.findById(userId);
        const daily = user?.preferences?.notifications?.digestSchedule?.daily?.enabled === true;
        if (!daily) return null;
        const frequency = user?.preferences?.notifications?.frequency as
          'minimal' | 'balanced' | 'proactive' | undefined;
        return {
          enabled: true,
          time: user?.preferences?.notifications?.digestSchedule?.daily?.time,
          frequency: frequency ?? 'balanced',
        };
      },
      enqueueEmailForDigest: async (item: IEmailDigestPendingItem): Promise<void> => {
        await emailDigestRepo.add(item);
      },
      dashboardBaseUrl: dashboardBaseUrlForDigest || undefined,
      // Quiet hours hold email and push too. Asked as for an 'info' alert: the critical-alert
      // exception lets texts through, not email and push (a child asking for help is sent at
      // once by the service before this is asked).
      getEmailPushNotBefore: async (userId: string): Promise<Date | null> =>
        quietHoursLookup(userId, 'info'),
    };
  }

  const service = new NotificationService(
    agents,
    deliveryRouter,
    smsDigestOptions,
    emailDigestOptions
  );
  // Why each alert was sent, held, kept for a digest or skipped (read by the admin explain view).
  if (database) service.useDecisionRecorder(new NotificationDecisionRepository(database));
  return service;
}

/**
 * Process immediate flush jobs - checks for pending flush_email_digests jobs
 * with immediate: true flag and processes them right away.
 */
async function processImmediateFlushJobs(
  database: Db,
  transport: IEmailTransport,
  fromEmail: string,
  fromName: string,
  dashboardBaseUrl: string,
  insightService?: DigestInsightService
): Promise<void> {
  try {
    // Find pending immediate flush jobs
    const result = await database.collection('jobs').findOneAndUpdate(
      {
        type: 'flush_email_digests',
        status: 'pending',
        'data.immediate': true,
      },
      {
        $set: {
          status: 'processing',
          lastAttemptAt: new Date(),
        },
        $inc: { attempts: 1 },
      }
    );

    if (!result) {
      return; // No immediate jobs to process
    }

    const jobData = result as unknown as {
      _id: string;
      data?: { userId?: string };
    };
    const userId = jobData.data?.userId;

    if (!userId) {
      // Mark job as failed
      await database.collection('jobs').updateOne(
        { _id: jobData._id as unknown as never },
        {
          $set: {
            status: 'failed',
            error: 'Missing userId in job data',
            completedAt: new Date(),
          },
        }
      );
      return;
    }

    logger.info({ userId, job: 'immediate-flush' }, 'processing digest');

    // Use DigestSender to send the digest for this specific user
    // eslint-disable-next-line @typescript-eslint/naming-convention
    const { DigestSender } = await import('./digest/digest-sender');
    const { digestServerAiConsent } = await import('./digest/digest-server-ai-consent');
    // eslint-disable-next-line @typescript-eslint/naming-convention
    const { EmailDigestPendingRepository, CommunicationLogRepository } =
      await import('@scholaracle/database');

    const repo = new EmailDigestPendingRepository(database);
    const commLogRepo = new CommunicationLogRepository(database);
    const digestSender = new DigestSender(
      database,
      transport,
      fromEmail,
      fromName,
      dashboardBaseUrl,
      repo,
      commLogRepo,
      insightService,
      digestServerAiConsent(database)
    );

    await digestSender.sendDigestForUser(userId);

    // Mark job as completed
    await database.collection('jobs').updateOne(
      { _id: jobData._id as unknown as never },
      {
        $set: {
          status: 'completed',
          completedAt: new Date(),
        },
      }
    );

    logger.info({ userId, job: 'immediate-flush' }, 'digest sent');
  } catch (error) {
    logger.error({ err: error, job: 'immediate-flush' }, 'immediate flush failed');
  }
}

/**
 * Start the notification worker.
 *
 * @param config - Worker configuration
 */
export async function startWorker(config: IWorkerConfig = {}): Promise<void> {
  initSentry();
  installProcessHandlers(logger);

  const mongodbUri =
    config.mongodbUri ??
    process.env['MONGODB_URI'] ??
    process.env['MONGO_URL'] ??
    'mongodb://localhost:27017';
  const dbName = process.env['MONGODB_DB_NAME'] ?? 'scholaracle';

  // Connect to MongoDB
  const mongoClient = new MongoClient(mongodbUri);
  await mongoClient.connect();
  const database: Db = mongoClient.db(dbName);

  // Initialize queue
  const mongoQueue = new MongoQueue(database);

  const sendGridConfig = getSendGridConfig(config);
  const emailTransport = getEmailTransport(config);
  // One SMS stack for the process: alert texts and the daily summary go through the same gate.
  const smsStack = createSmsStack(database);
  const texts = describeSmsStack(smsStack);
  logger.info({ texts: texts.texts }, texts.message);
  // Initialize notification service (with SMS/email digest when database is available)
  const notificationService = initializeNotificationService(
    config,
    database,
    emailTransport,
    smsStack
  );

  // Resolve all alert recipients for a student (owner + accepted contacts)
  const resolveAll = (studentId: string): ReturnType<typeof resolveAllAlertRecipients> =>
    resolveAllAlertRecipients(studentId, database);

  // Initialize worker
  const pollIntervalMs = config.pollIntervalMs ?? 1000;
  const concurrency = config.concurrency ?? 10;
  const notificationWorker = new NotificationWorker(mongoQueue, notificationService, {
    pollIntervalMs,
    concurrency,
    resolveAllAlertRecipients: resolveAll,
    // Ladder reminders go out as `deliver` jobs on this same queue: a push to the phone and
    // an email with a link. The API builds the same sender for the parent's Nudge button.
    // The queue is also where a reminder that falls in quiet hours waits until they end.
    processGuidanceJob: createMongoGuidanceProcessor(
      database,
      createReminderSink({ database, queue: mongoQueue, webOrigin: smsWebOrigin() }),
      mongoQueue
    ),
    // Every email and push it delivers is kept in the recipient's "Messages to you" (texts
    // are kept by the text gate itself).
    messageRecorder: new MessageRecorder(new CommunicationLogRepository(database)),
  });

  // Start notification worker
  notificationWorker.start();

  if (smsStack) {
    // Each person's daily text summary goes at their own time on their school days.
    const textSummaries = new TextSummaryFlusher(database, smsStack.guardedSender);
    safeInterval(
      'text-summary',
      async () => {
        await textSummaries.flush(new Date());
      },
      60_000
    );
    // Serious missing work (3+ new for one child in a sync, or still missing after 2 school
    // days) is texted at once, even to people who keep their texts for the summary.
    const escalator = new MissingWorkEscalator(
      database,
      smsStack.guardedSender,
      new ShortLinkService({ database })
    );
    safeInterval(
      'missing-escalation',
      async () => {
        await escalator.sweep(new Date());
      },
      60_000
    );
  }

  const dashboardBaseUrl =
    process.env['BASE_URL'] ?? process.env['WEB_URL'] ?? process.env['NEXT_PUBLIC_APP_URL'] ?? '';

  const insightsLlm = resolveLlmConfig('insights');
  const digestInsightService = insightsLlm
    ? new DigestInsightService({ llmClient: new LlmClient(insightsLlm) })
    : undefined;

  // Scheduled digest flush (runs every 60 seconds)
  safeInterval(
    'email-digest',
    () =>
      flushEmailDigests(
        database,
        emailTransport,
        sendGridConfig.fromEmail,
        sendGridConfig.fromName,
        dashboardBaseUrl,
        digestInsightService
      ),
    60_000
  );

  // Scheduled glance email flush (runs every 60 seconds)
  const glanceInsightService = insightsLlm
    ? new GlanceInsightService({ llmClient: new LlmClient(insightsLlm) })
    : undefined;
  safeInterval(
    'glance-email',
    () =>
      flushGlanceEmails(
        database,
        emailTransport,
        sendGridConfig.fromEmail,
        sendGridConfig.fromName,
        dashboardBaseUrl,
        glanceInsightService
      ),
    60_000
  );

  // Immediate digest flush job processor (checks every 5 seconds for immediate jobs)
  safeInterval(
    'immediate-flush',
    () =>
      processImmediateFlushJobs(
        database,
        emailTransport,
        sendGridConfig.fromEmail,
        sendGridConfig.fromName,
        dashboardBaseUrl,
        digestInsightService
      ),
    5_000
  );

  const staleRunReaperInterval = safeInterval(
    'ingest-stale-run-reaper',
    () => abandonStaleStartedRuns(database),
    60_000
  );

  logger.info('notification stack started (legacy server sync disabled)');

  // -----------------------------------------------------------------------
  // Worker heartbeat — report capacity + resource usage to MongoDB
  // -----------------------------------------------------------------------
  const syncConcurrency = 0;
  const workerId = `worker-${process.pid}-${Date.now()}`;
  const heartbeats = database.collection('worker_heartbeats');

  // Create TTL index so stale heartbeats auto-expire after 2 minutes
  heartbeats.createIndex({ lastHeartbeat: 1 }, { expireAfterSeconds: 120 }).catch(() => {
    /* index may already exist */
  });

  async function sendHeartbeat(): Promise<void> {
    const mem = process.memoryUsage();
    await heartbeats.updateOne(
      { workerId },
      {
        $set: {
          workerId,
          pid: process.pid,
          syncConcurrency,
          activeSyncJobs: 0,
          memoryMB: {
            rss: Math.round(mem.rss / 1_048_576),
            heapUsed: Math.round(mem.heapUsed / 1_048_576),
            heapTotal: Math.round(mem.heapTotal / 1_048_576),
          },
          lastHeartbeat: new Date(),
          startedAt: new Date(),
        },
        $setOnInsert: { createdAt: new Date() },
      },
      { upsert: true }
    );
  }

  // Send first heartbeat immediately, then every 30 seconds (best effort —
  // warn-level, not reported to Sentry)
  void sendHeartbeat().catch((error: unknown) => {
    logger.warn({ err: error, job: 'heartbeat' }, 'heartbeat failed');
  });
  const heartbeatInterval = safeInterval('heartbeat', sendHeartbeat, 30_000, {
    level: 'warn',
    isReported: false,
  });

  // -----------------------------------------------------------------------
  // Sync staleness monitor — emails account owners when syncs are overdue
  // -----------------------------------------------------------------------
  const stalenessMonitor = new SyncStalenessMonitor(database, emailTransport, {
    ...buildSyncStalenessConfigFromEnv(process.env),
    fromEmail: sendGridConfig.fromEmail,
    fromName: sendGridConfig.fromName,
  });
  stalenessMonitor.start();

  const repairNightlyInterval = startRepairNightlySchedule(database);

  // Student weekly review (Sunday 18:00 local; WEEKLY_REVIEW_ENABLED=true turns it on).
  // Deliveries ride the same `deliver` jobs the notification worker above drains.
  const weeklyReviewSchedule = startWeeklyReviewSchedule(database, mongoQueue, {
    webOrigin: dashboardBaseUrl || smsWebOrigin(),
  });

  // Minimal HTTP server for Railway health check (GET /api/health)
  const port = parseInt(process.env['PORT'] ?? '3003', 10);
  const healthServer = createServer((req, res) => {
    if (req.url === '/api/health' && req.method === 'GET') {
      void (async (): Promise<void> => {
        try {
          // Actually verify MongoDB is reachable
          await database.command({ ping: 1 });
          const mem = process.memoryUsage();
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              status: 'ok',
              workerId,
              syncConcurrency,
              activeSyncJobs: 0,
              memoryMB: Math.round(mem.rss / 1_048_576),
            })
          );
        } catch (error) {
          logger.warn({ err: error }, 'health check failed - mongodb unreachable');
          const mem = process.memoryUsage();
          res.writeHead(503, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              status: 'unhealthy',
              reason: 'mongodb_unreachable',
              workerId,
              syncConcurrency,
              activeSyncJobs: 0,
              memoryMB: Math.round(mem.rss / 1_048_576),
            })
          );
        }
      })();
      return;
    }
    res.writeHead(404);
    res.end();
  });
  healthServer.listen(port, () => {
    logger.info({ port }, 'health check server listening');
  });

  logger.info('notification worker started');

  // Handle graceful shutdown
  const shutdown = async (): Promise<void> => {
    logger.info('shutting down worker');
    clearInterval(heartbeatInterval);
    clearInterval(staleRunReaperInterval);
    if (repairNightlyInterval) clearInterval(repairNightlyInterval);
    weeklyReviewSchedule?.stop();
    stalenessMonitor.stop();
    healthServer.close();
    await notificationWorker.stop();
    // Remove heartbeat record so capacity is recalculated immediately
    await heartbeats.deleteOne({ workerId }).catch(() => {
      /* best effort */
    });
    await mongoClient.close();
    logger.info('worker stopped');
    if (process.env['NODE_ENV'] !== 'test') {
      process.exit(0);
    }
  };

  process.on('SIGTERM', () => {
    void shutdown();
  });
  process.on('SIGINT', () => {
    void shutdown();
  });
}

// Start worker if this file is run directly (never when Jest imports this module)
if (require.main === module && process.env['JEST_WORKER_ID'] === undefined) {
  startWorker().catch((error: unknown) => {
    logger.fatal({ err: error }, 'failed to start worker');
    if (process.env['JEST_WORKER_ID'] === undefined) {
      process.exit(1);
    }
  });
}
