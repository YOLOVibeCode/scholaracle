/**
 * Admin diagnostics and manual operations endpoints
 */
import { Router, type Request, type Response } from 'express';
import type { Db } from 'mongodb';
import { ObjectId } from 'mongodb';
import { AdminAuthService } from '@scholaracle/auth';
import { resolveStudentTimeZone, slcQueryForChild } from '@scholaracle/agents';
import {
  NotificationDecisionRepository,
  StudentRepository,
  explainMissingWork,
} from '@scholaracle/database';
import { ValidationError } from '@scholaracle/contracts';
import { adminAuthMiddleware } from '../../../middleware/adminAuth';
import { asyncHandler } from '../../../middleware/asyncHandler';

export interface IDiagnosticsRouterConfig {
  readonly database: Db;
  readonly jwtSecret: string;
  readonly sendGridApiKey?: string;
  readonly sendGridFromEmail?: string;
  readonly sendGridFromName?: string;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export interface IManualDigestAlert {
  readonly title: string;
  readonly message: string;
}

export interface IManualDigestEmail {
  readonly subject: string;
  readonly text: string;
  readonly html: string;
}

/**
 * The email a manual digest flush sends to one recipient. Student names and alert text come
 * from school portals, so the HTML shows them as text.
 *
 * @param updateCount how many updates were pending, when some of their alerts no longer exist
 */
export function buildManualDigestEmail(
  studentName: string,
  alerts: readonly IManualDigestAlert[],
  updateCount: number = alerts.length
): IManualDigestEmail {
  const rows = alerts
    .map(
      (alert) =>
        `<li><strong>${escapeHtml(alert.title)}</strong><br>${escapeHtml(alert.message)}</li>`
    )
    .join('');

  return {
    subject: `Daily Digest for ${studentName}`,
    text: `Scholarmancy Digest: ${updateCount} updates for ${studentName}`,
    html:
      `<h2>Scholarmancy Digest for ${escapeHtml(studentName)}</h2>` +
      `<p>You have ${updateCount} update(s):</p><ul>${rows}</ul><p>--<br>Scholarmancy</p>`,
  };
}

/**
 * Manual digest flush - processes pending digest items and sends emails immediately
 */
async function manualFlushDigests(
  database: Db,
  userId: string,
  sendGridApiKey: string,
  fromEmail: string,
  fromName: string
): Promise<{ sent: number; recipients: string[]; errors: string[] }> {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const sgMail = require('@sendgrid/mail');
  sgMail.setApiKey(sendGridApiKey);

  const items = await database.collection('email_digest_pending').find({ userId }).toArray();

  if (items.length === 0) {
    return { sent: 0, recipients: [], errors: [] };
  }

  // Group by recipient
  const byRecipient = new Map<string, unknown[]>();
  for (const item of items) {
    const email = (item as unknown as { recipientEmail: string }).recipientEmail;
    const list = byRecipient.get(email) ?? [];
    list.push(item);
    byRecipient.set(email, list);
  }

  const recipients: string[] = [];
  const errors: string[] = [];

  for (const [recipientEmail, recipientItems] of byRecipient) {
    const first = recipientItems[0] as unknown as { studentName?: string; alertId: unknown };
    const studentName = first.studentName || 'Your Student';

    const alerts: IManualDigestAlert[] = [];
    for (const item of recipientItems) {
      const alertId =
        typeof (item as unknown as { alertId: unknown }).alertId === 'string'
          ? new ObjectId((item as unknown as { alertId: string }).alertId)
          : (item as unknown as { alertId: unknown }).alertId;
      const alert = await database.collection('slc_alerts').findOne({ _id: alertId as never });
      if (alert) {
        const found = alert as unknown as { title?: unknown; message?: unknown };
        alerts.push({ title: String(found.title ?? ''), message: String(found.message ?? '') });
      }
    }

    const { subject, text, html } = buildManualDigestEmail(
      studentName,
      alerts,
      recipientItems.length
    );

    try {
      await sgMail.send({
        to: recipientEmail,
        from: { email: fromEmail, name: fromName },
        subject: subject,
        text,
        html: html,
      });

      recipients.push(recipientEmail);

      // Log it
      await database.collection('slc_communication_log').insertOne({
        userId: new ObjectId(userId),
        channel: 'email',
        type: 'notification',
        subject: subject,
        content: html,
        recipientEmail: recipientEmail,
        status: 'sent',
        sentAt: new Date(),
        triggeredBy: 'manual_admin',
        templateName: 'email_digest_manual',
        createdAt: new Date(),
      });
    } catch (error) {
      errors.push(`${recipientEmail}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  // Clear pending items
  await database.collection('email_digest_pending').deleteMany({ userId });

  return { sent: recipients.length, recipients, errors };
}

/**
 * Create diagnostics router
 */
export function createDiagnosticsRouter(config: IDiagnosticsRouterConfig): Router {
  const router = Router();
  const adminAuthService = new AdminAuthService(config.database, config.jwtSecret);

  // Apply admin auth middleware to all routes
  router.use(adminAuthMiddleware(adminAuthService));

  /**
   * POST /api/admin/diagnostics/flush-digests
   * Manually flush pending digest emails for a user
   */
  router.post(
    '/flush-digests',
    asyncHandler(async (req: Request, res: Response) => {
      const { userId } = req.body as { userId?: string };

      if (!userId) {
        throw new ValidationError('userId is required');
      }

      const sendGridApiKey = config.sendGridApiKey ?? process.env['SENDGRID_API_KEY'];
      const fromEmail =
        config.sendGridFromEmail ??
        process.env['SENDGRID_FROM_EMAIL'] ??
        'noreply@scholarmancy.com';
      const fromName =
        config.sendGridFromName ?? process.env['SENDGRID_FROM_NAME'] ?? 'Scholarmancy';

      if (!sendGridApiKey) {
        res.status(500).json({ success: false, error: 'SendGrid not configured' });
        return;
      }

      const result = await manualFlushDigests(
        config.database,
        userId,
        sendGridApiKey,
        fromEmail,
        fromName
      );

      res.status(200).json({
        success: true,
        message: `Flushed digests for ${result.sent} recipient(s)`,
        ...result,
      });
    })
  );

  /**
   * GET /api/admin/diagnostics/pending-digests/:userId
   * Check pending digest items for a user
   */
  router.get(
    '/pending-digests/:userId',
    asyncHandler(async (req: Request, res: Response) => {
      const { userId } = req.params;

      const items = await config.database
        .collection('email_digest_pending')
        .find({ userId })
        .toArray();

      const byRecipient = new Map<string, number>();
      for (const item of items) {
        const email = (item as unknown as { recipientEmail: string }).recipientEmail;
        byRecipient.set(email, (byRecipient.get(email) ?? 0) + 1);
      }

      res.status(200).json({
        success: true,
        totalItems: items.length,
        recipients: Array.from(byRecipient.entries()).map(([email, count]) => ({
          email,
          itemCount: count,
        })),
      });
    })
  );

  /**
   * POST /api/admin/diagnostics/create-sample-digest
   * Create sample digest alerts with grade data for testing
   */
  router.post(
    '/create-sample-digest',
    asyncHandler(async (req: Request, res: Response) => {
      const { userId, studentId } = req.body as { userId?: string; studentId?: string };

      if (!userId || !studentId) {
        throw new ValidationError('userId and studentId are required');
      }

      // Create various types of alerts
      const now = new Date();
      const alerts = [
        {
          userId: new ObjectId(userId),
          studentId: new ObjectId(studentId),
          studentName: 'Avery Sample',
          type: 'grade_drop',
          severity: 'warning',
          title: 'Grade Drop: English',
          message:
            'Grade has dropped from 85% to 76% in English. Recent missing assignments may be affecting the grade.',
          metadata: {
            courseName: 'English',
            oldGrade: 85,
            newGrade: 76,
          },
          createdAt: new Date(now.getTime() - 2 * 3600000), // 2 hours ago
          read: false,
        },
        {
          userId: new ObjectId(userId),
          studentId: new ObjectId(studentId),
          studentName: 'Avery Sample',
          type: 'assignment_due',
          severity: 'info',
          title: 'Due Tomorrow: Math Homework Ch. 12',
          message: 'Assignment "Chapter 12 Practice Problems" is due tomorrow at 11:59 PM.',
          metadata: {
            courseName: 'Algebra 1',
            assignmentTitle: 'Chapter 12 Practice Problems',
            dueDate: new Date(now.getTime() + 24 * 3600000).toISOString(),
          },
          createdAt: new Date(now.getTime() - 1 * 3600000), // 1 hour ago
          read: false,
        },
        {
          userId: new ObjectId(userId),
          studentId: new ObjectId(studentId),
          studentName: 'Avery Sample',
          type: 'missing_assignment',
          severity: 'critical',
          title: 'Missing Assignment: Science Lab Report',
          message:
            'Lab Report #3 was due 3 days ago and is still missing. This assignment is worth 50 points.',
          metadata: {
            courseName: 'Science',
            assignmentTitle: 'Lab Report #3',
            pointsWorth: 50,
          },
          createdAt: new Date(now.getTime() - 30 * 60000), // 30 min ago
          read: false,
        },
        {
          userId: new ObjectId(userId),
          studentId: new ObjectId(studentId),
          studentName: 'Avery Sample',
          type: 'grade_improvement',
          severity: 'positive',
          title: 'Great Work: History Grade Up',
          message:
            'History grade improved from 82% to 89% after recent test. Keep up the good work!',
          metadata: {
            courseName: 'History',
            oldGrade: 82,
            newGrade: 89,
          },
          createdAt: new Date(now.getTime() - 4 * 3600000), // 4 hours ago
          read: false,
        },
      ];

      // Insert alerts
      const alertResults = await config.database.collection('slc_alerts').insertMany(alerts);
      const alertIds = Object.values(alertResults.insertedIds);

      // Queue the sample digest only for the target user's own email and the student's
      // real name. Never hardcode recipients: this endpoint must not mail anyone else.
      const targetUser = await config.database
        .collection('users')
        .findOne({ _id: new ObjectId(userId) }, { projection: { email: 1 } });
      const targetStudent = await config.database
        .collection('students')
        .findOne({ _id: new ObjectId(studentId) }, { projection: { name: 1 } });
      const recipientEmail = typeof targetUser?.['email'] === 'string' ? targetUser['email'] : null;
      if (!recipientEmail) {
        throw new ValidationError('userId does not match a user with an email');
      }
      const studentName =
        typeof targetStudent?.['name'] === 'string' ? targetStudent['name'] : 'Sample Student';
      const digestItems = [];
      let alertIndex = 0;
      for (const alertId of alertIds) {
        const alert = alerts[alertIndex];
        alertIndex++;
        if (alert) {
          digestItems.push({
            userId,
            alertId: alertId.toString(),
            studentId,
            studentName,
            recipientEmail,
            recipientType: 'parent',
            severity: alert.severity,
            alertType: alert.type,
            subject: alert.title,
            body: alert.message,
            courseName: (alert.metadata as { courseName?: string }).courseName,
            assignmentTitle: (alert.metadata as { assignmentTitle?: string }).assignmentTitle,
            createdAt: alert.createdAt,
          });
        }
      }

      await config.database.collection('email_digest_pending').insertMany(digestItems);

      res.status(200).json({
        success: true,
        message: `Created ${alerts.length} sample alerts and queued ${digestItems.length} digest items`,
        alertCount: alerts.length,
        digestItemCount: digestItems.length,
      });
    })
  );

  /**
   * GET /api/admin/diagnostics/sync-status
   * Check sync jobs and runs status for diagnostics
   */
  router.get(
    '/sync-status',
    asyncHandler(async (_req: Request, res: Response) => {
      const db = config.database;

      // Check jobs collection
      const recentJobs = await db
        .collection('jobs')
        .find({ type: 'sync' })
        .sort({ createdAt: -1 })
        .limit(10)
        .toArray();

      const jobStats = {
        pending: await db.collection('jobs').countDocuments({ type: 'sync', status: 'pending' }),
        processing: await db
          .collection('jobs')
          .countDocuments({ type: 'sync', status: 'processing' }),
        completed: await db
          .collection('jobs')
          .countDocuments({ type: 'sync', status: 'completed' }),
        failed: await db.collection('jobs').countDocuments({ type: 'sync', status: 'failed' }),
      };

      // Check sync_runs collection
      const recentSyncRuns = await db
        .collection('sync_runs')
        .find({})
        .sort({ createdAt: -1 })
        .limit(10)
        .toArray();

      // Check slc_runs collection
      const recentSlcRuns = await db
        .collection('slc_runs')
        .find({})
        .sort({ startedAt: -1 })
        .limit(10)
        .toArray();

      // Check for stuck jobs (processing for >5 minutes)
      const stuckJobs = await db
        .collection('jobs')
        .find({
          type: 'sync',
          status: 'processing',
          lockedAt: { $lt: new Date(Date.now() - 5 * 60 * 1000) },
        })
        .toArray();

      res.status(200).json({
        success: true,
        jobStats,
        recentJobs: recentJobs.map((j) => ({
          id: j._id,
          name: j['name'],
          status: j['status'],
          studentId: j['data']?.['studentId'],
          provider: j['data']?.['provider'],
          createdAt: j['createdAt'],
          scheduledFor: j['scheduledFor'],
          attempts: j['attempts'] || 0,
          lockedAt: j['lockedAt'],
          error: j['error'],
        })),
        recentSyncRuns: recentSyncRuns.map((r) => ({
          id: r._id,
          jobId: r['jobId'],
          status: r['status'],
          studentId: r['studentId'],
          provider: r['provider'],
          createdAt: r['createdAt'],
          completedAt: r['completedAt'],
          error: r['error'],
        })),
        recentSlcRuns: recentSlcRuns.map((r) => ({
          runId: r['runId'],
          status: r['status'],
          sourceId: r['sourceId'],
          startedAt: r['startedAt'],
          committedAt: r['committedAt'],
          error: r['error'],
          steps: r['steps'],
          stats: r['stats'],
          warnings: r['warnings'],
          lastCursor: r['lastCursor'],
          newCursor: r['newCursor'],
        })),
        stuckJobs: stuckJobs.length,
        diagnosis: {
          jobsCreated: recentJobs.length > 0,
          syncWorkerProcessing: recentSyncRuns.length > 0,
          hasPendingJobs: jobStats.pending > 0,
          hasStuckJobs: stuckJobs.length > 0,
          issue:
            jobStats.pending > 0 && recentSyncRuns.length === 0
              ? 'Legacy sync_jobs are pending but no sync_runs were written (server sync is disabled; ignore unless migrating old data)'
              : stuckJobs.length > 0
                ? 'Legacy sync jobs are stuck in processing'
                : recentJobs.length === 0
                  ? 'No legacy sync_jobs in window — client-led ingest uses slc_runs and sync_requests'
                  : 'Legacy sync job pipeline only; client ingest health is slc_runs',
        },
      });
    })
  );

  /**
   * GET /api/admin/diagnostics/student-data/:studentId
   * Query SLC collections for a student's academic data
   */
  router.get(
    '/student-data/:studentId',
    asyncHandler(async (req: Request, res: Response) => {
      const { studentId } = req.params;
      const db = config.database;

      const student = await db.collection('students').findOne({ _id: new ObjectId(studentId!) });
      const sourceIds = ((student?.['dataSources'] ?? []) as Array<{ id: string }>).map(
        (ds) => ds.id
      );

      const sourceFilter =
        sourceIds.length > 0
          ? { $or: [{ sourceId: { $in: sourceIds } }, { 'key.studentExternalId': studentId }] }
          : { 'key.studentExternalId': studentId };

      const [courses, grades, assignments, attendance] = await Promise.all([
        db.collection('slc_courses').find(sourceFilter).sort({ updatedAt: -1 }).limit(50).toArray(),
        db
          .collection('slc_grade_snapshots')
          .find(sourceFilter)
          .sort({ updatedAt: -1 })
          .limit(50)
          .toArray(),
        db
          .collection('slc_assignments')
          .find(sourceFilter)
          .sort({ updatedAt: -1 })
          .limit(50)
          .toArray(),
        db
          .collection('slc_attendance_events')
          .find(sourceFilter)
          .sort({ updatedAt: -1 })
          .limit(50)
          .toArray(),
      ]);

      res.status(200).json({
        success: true,
        studentId,
        counts: {
          courses: courses.length,
          grades: grades.length,
          assignments: assignments.length,
          attendance: attendance.length,
        },
        courses: courses.map((c) => ({
          title: c['record']?.['title'],
          externalId: c['key']?.['externalId'],
          provider: c['key']?.['provider'],
          updatedAt: c['updatedAt'],
        })),
        grades: grades.map((g) => ({
          courseExternalId: g['record']?.['courseExternalId'],
          letterGrade: g['record']?.['letterGrade'],
          percentage: g['record']?.['percentage'],
          asOfDate: g['record']?.['asOfDate'],
          provider: g['key']?.['provider'],
          updatedAt: g['updatedAt'],
        })),
      });
    })
  );

  /**
   * GET /api/admin/diagnostics/ingest-runs/:studentId?limit=20
   * A child's recent sync runs, newest first: outcome, timing, steps, and for a failed run what
   * the client said it knew (`failureContext`: stage, last phase, portal host, platform).
   */
  router.get(
    '/ingest-runs/:studentId',
    asyncHandler(async (req: Request, res: Response) => {
      const { studentId } = req.params;
      if (studentId === undefined || !ObjectId.isValid(studentId)) {
        throw new ValidationError('studentId must be a student id');
      }
      const limit = Math.min(
        Math.max(Number.parseInt(String(req.query['limit'] ?? '20'), 10) || 20, 1),
        50
      );
      const db = config.database;
      const student = await db.collection('students').findOne({ _id: new ObjectId(studentId) });
      if (student === null) {
        res.status(404).json({ success: false, error: 'Student not found' });
        return;
      }
      const sourceIds = ((student['dataSources'] ?? []) as Array<{ id?: string }>)
        .map((ds) => ds.id)
        .filter((id): id is string => typeof id === 'string' && id !== '');
      const runs =
        sourceIds.length === 0
          ? []
          : await db
              .collection('slc_runs')
              .find({ sourceId: { $in: sourceIds } })
              .sort({ startedAt: -1 })
              .limit(limit)
              .toArray();
      res.status(200).json({
        success: true,
        studentId,
        runs: runs.map((r) => ({
          runId: r['runId'],
          sourceId: r['sourceId'],
          status: r['status'],
          startedAt: r['startedAt'],
          uploadedAt: r['uploadedAt'],
          committedAt: r['committedAt'],
          failedAt: r['failedAt'],
          error: r['error'],
          opCount: r['opCount'],
          clientMeta: r['clientMeta'],
          failureContext: r['failureContext'],
          warnings: r['warnings'],
          steps: r['steps'],
        })),
      });
    })
  );

  /**
   * GET /api/admin/diagnostics/explain-missing/:studentId
   * Why a child's missing count is what it is: every row the portals mark missing, with the rule
   * that keeps or drops it. `counted` is the number the board and the texted summaries show.
   */
  router.get(
    '/explain-missing/:studentId',
    asyncHandler(async (req: Request, res: Response) => {
      const { studentId } = req.params;
      if (studentId === undefined || !ObjectId.isValid(studentId)) {
        throw new ValidationError('studentId must be a student id');
      }
      const db = config.database;
      const student = await new StudentRepository(db).findById(studentId);
      if (student === null) {
        res.status(404).json({ success: false, error: 'Student not found' });
        return;
      }
      const filter = await slcQueryForChild(db, student);
      const now = new Date();
      if (filter === null) {
        res.status(200).json({
          success: true,
          studentId,
          asOf: now.toISOString(),
          explanation: null,
          note: 'This child has no portal rows to count.',
        });
        return;
      }
      const explanation = await explainMissingWork(db, {
        filter,
        dataUserId: student.dataUserId(),
        timeZone: await resolveStudentTimeZone(db, student),
        now,
      });
      res.status(200).json({ success: true, studentId, asOf: now.toISOString(), explanation });
    })
  );

  /**
   * GET /api/admin/diagnostics/explain-message/:studentId?days=7
   * Why alerts about a child were sent, held, kept for a digest or skipped, per person and
   * channel, beside the sends that actually went out. Ids and codes only: no addresses, numbers
   * or message text.
   */
  router.get(
    '/explain-message/:studentId',
    asyncHandler(async (req: Request, res: Response) => {
      const { studentId } = req.params;
      if (studentId === undefined || !ObjectId.isValid(studentId)) {
        throw new ValidationError('studentId must be a student id');
      }
      const days = Math.min(
        Math.max(Number.parseInt(String(req.query['days'] ?? '7'), 10) || 7, 1),
        60
      );
      const db = config.database;
      const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
      const decisions = await new NotificationDecisionRepository(db).listForStudent(
        studentId,
        since
      );
      const tally: Record<string, number> = {};
      for (const d of decisions) {
        const key = `${d.channel}:${d.outcome}:${d.reason}`;
        tally[key] = (tally[key] ?? 0) + 1;
      }
      const sends = await db
        .collection('communication_logs')
        .find(
          { studentIds: studentId, createdAt: { $gte: since } },
          {
            projection: {
              _id: 0,
              channel: 1,
              kind: 1,
              status: 1,
              recipientUserId: 1,
              failureReason: 1,
              createdAt: 1,
            },
          }
        )
        .sort({ createdAt: -1 })
        .limit(100)
        .toArray();
      res
        .status(200)
        .json({ success: true, studentId, since: since.toISOString(), tally, decisions, sends });
    })
  );

  return router;
}
