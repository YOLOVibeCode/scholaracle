import { Router, type Request, type Response } from 'express';
import type { Db, Document } from 'mongodb';
import { RRule } from 'rrule';
import { AuthService } from '@scholaracle/auth';
import {
  AuthenticationError,
  NotFoundError,
  RateLimitError,
  ValidationError,
} from '@scholaracle/contracts';
import {
  AgendaIntelligenceService,
  isSmsRecipientReason,
  resolveLlmConfig,
  SmsNotSentError,
  studentIdsOf,
} from '@scholaracle/agents';
import { authMiddleware } from '../../middleware/auth';
import { asyncHandler } from '../../middleware/asyncHandler';
import { logger } from '../../logger';
import {
  AgendaOverrideRepository,
  CommunicationLogRepository,
  StudentRepository,
  UserRepository,
} from '@scholaracle/database';
import type { NotificationService } from '@scholaracle/agents';
import { checkAiRateLimit, recordAiUsage } from '../../services/ai-rate-limit';
import {
  hasServerAiConsentForAll,
  serverAiConsentedAccounts,
} from '../../services/consent/serverAiConsent';
import { visibleSlcRows } from './visibleSlcRows';

export interface IAgendaRouterConfig {
  readonly database: Db;
  readonly notificationService?: NotificationService;
  /**
   * The secret the server signs tokens with. Pass the server's own, so the agenda accepts
   * exactly the tokens every other route accepts. Left out, AuthService falls back to
   * JWT_SECRET and then to its own default, which is not the server's development default.
   */
  readonly jwtSecret?: string;
}

/**
 * What to tell the person when a reminder did not go out. `reason` is the delivery's code
 * (`no_consent`, `opted_out`, …); it stays in the history row and never reaches the screen.
 */
function reminderNotSent(reason: string | undefined): {
  readonly status: number;
  readonly message: string;
} {
  if (reason === 'no_consent') {
    return {
      status: 409,
      message: 'Texts are not turned on for your number. Turn on text alerts in Settings first.',
    };
  }
  if (reason === 'opted_out') {
    return {
      status: 409,
      message:
        'This number has opted out of texts from Scholarmancy. Reply START to turn them back on.',
    };
  }
  // Not a phone number, or one Twilio says cannot get texts (a landline, for one).
  if (isSmsRecipientReason(reason)) {
    return {
      status: 409,
      message: 'The phone number on your account is not a number we can text.',
    };
  }
  if (reason === 'rate_limited') {
    return { status: 429, message: 'Too many texts to this number for now. Try again later.' };
  }
  return { status: 503, message: 'The reminder could not be sent. Try again later.' };
}

/** `[studentId]` when it names a child this person can see, else `[]`. */
async function visibleStudentIds(database: Db, userId: string, raw: unknown): Promise<string[]> {
  const [studentId] = studentIdsOf(raw);
  if (studentId === undefined) return [];
  const student = await new StudentRepository(database).findById(studentId);
  return student?.hasAccess(userId) === true ? [studentId] : [];
}

/** What is kept in the history about a delivery that broke. A text's reason is always a code. */
function reasonThrown(error: unknown): string {
  if (error instanceof SmsNotSentError) return error.reason;
  return error instanceof Error ? error.message : 'unknown_error';
}

export type AgendaImportance = 'critical' | 'high' | 'medium' | 'low';

export interface IAgendaReminder {
  readonly channel: 'sms' | 'email';
  readonly sentAt: string;
  readonly status: 'sent' | 'delivered' | 'failed';
}

export interface IAgendaItem {
  readonly id: string;
  readonly type: 'assignment' | 'event_occurrence';
  readonly title: string;
  readonly timeAt: string; // ISO
  readonly studentExternalId?: string;
  readonly institutionExternalId?: string;
  readonly courseExternalId?: string;
  readonly courseName?: string;
  readonly snoozedUntil?: string;
  /** Resolved from students collection (studentId === studentExternalId). */
  readonly studentName?: string;
  /** True when timeAt < now for assignments. */
  readonly isOverdue?: boolean;
  readonly assignmentStatus?: 'missing' | 'submitted' | 'graded' | 'late' | 'unknown';
  readonly eventCategory?:
    | 'test'
    | 'quiz'
    | 'classwork'
    | 'project'
    | 'meeting'
    | 'field_trip'
    | 'activity'
    | 'deadline'
    | 'other';
  readonly pointsPossible?: number;
  readonly pointsEarned?: number;
  readonly labels: string[];
  readonly importance: AgendaImportance;
  readonly aiSummary?: string;
  readonly reminders: IAgendaReminder[];
  /** Portal that produced this row. */
  readonly provider?: string;
  /** When the portal last showed this row (ISO). */
  readonly observedAt?: string;
}

function parseDateParam(v: unknown): Date | null {
  if (typeof v !== 'string' || !v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

function makeOccurrenceKey(seriesDoc: Record<string, unknown>, occurrenceStart: Date): string {
  const base = `${seriesDoc['userId']}|${seriesDoc['provider']}|${seriesDoc['adapterId']}|${seriesDoc['externalId']}|${occurrenceStart.toISOString()}`;
  return Buffer.from(base).toString('base64url');
}

function makeAssignmentOccurrenceKey(doc: Record<string, unknown>, dueAtIso: string): string {
  const base = `${doc['userId']}|${doc['provider']}|${doc['adapterId']}|${doc['externalId']}|${dueAtIso}`;
  return Buffer.from(base).toString('base64url');
}

type AssignmentStatus = 'missing' | 'submitted' | 'graded' | 'late' | 'unknown';
type EventCategory =
  | 'test'
  | 'quiz'
  | 'classwork'
  | 'project'
  | 'meeting'
  | 'field_trip'
  | 'activity'
  | 'deadline'
  | 'other';

function computeLabelsAndImportance(
  type: 'assignment' | 'event_occurrence',
  isOverdue: boolean,
  assignmentStatus?: AssignmentStatus,
  eventCategory?: EventCategory,
  timeAt?: string
): { labels: string[]; importance: AgendaImportance } {
  const labels: string[] = [];
  let importance: AgendaImportance = 'medium';

  if (type === 'assignment') {
    labels.push('assignment');
    if (assignmentStatus) labels.push(assignmentStatus);
    if (isOverdue) {
      labels.push('overdue');
      importance = 'critical';
    } else if (timeAt) {
      const due = new Date(timeAt);
      const now = new Date();
      const hoursUntil = (due.getTime() - now.getTime()) / (60 * 60 * 1000);
      if (hoursUntil <= 24 && hoursUntil > 0) labels.push('due-today');
      if (hoursUntil <= 48 && hoursUntil > 24) labels.push('due-tomorrow');
      if (hoursUntil <= 24 && hoursUntil > 0)
        importance = importance === 'medium' ? 'high' : importance;
      if (hoursUntil <= 0 && !isOverdue) importance = 'high';
    }
    if (assignmentStatus === 'missing') importance = importance === 'medium' ? 'high' : importance;
    if (assignmentStatus === 'graded') labels.push('graded');
  } else {
    labels.push('event');
    if (eventCategory) labels.push(eventCategory);
    if (eventCategory === 'test' || eventCategory === 'quiz') importance = 'high';
    if (timeAt) {
      const at = new Date(timeAt);
      const now = new Date();
      const hoursUntil = (at.getTime() - now.getTime()) / (60 * 60 * 1000);
      if (hoursUntil <= 24 && hoursUntil > 0) labels.push('due-today');
      if (hoursUntil <= 48 && hoursUntil > 24) labels.push('due-tomorrow');
    }
  }

  return { labels, importance };
}

/**
 * The model's one-line summaries on agenda items are off unless `AGENDA_AI_ENABLED=true`.
 *
 * The call is made while the page waits, on every agenda load (the dashboard home, the
 * agenda page and each student's view), and each one counts against the plan's monthly
 * allowance. So it is turned on per environment on purpose, dev first, like the weekly
 * review. Before 26 Nov 2026 it ran whenever the API held a direct vendor key, which no
 * deployed server did.
 */
export function isAgendaAiEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = env['AGENDA_AI_ENABLED']?.trim().toLowerCase();
  return raw === 'true' || raw === '1' || raw === 'yes';
}

/**
 * The agenda items whose data may go to the model for this viewer.
 *
 * One agenda can hold children of several owners (the viewer's own and children shared with
 * them). The viewer must have server AI on, or nothing goes. Then only the items of children
 * whose account owner has it on go; the rest keep their plain labels and get no summary.
 * Each summary is written per item from that item alone, so leaving items out changes
 * nothing for the ones sent.
 */
async function itemsAllowedForServerAi(
  database: Db,
  viewerUserId: string,
  items: readonly IAgendaItem[],
  ownerByItemId: ReadonlyMap<string, string>
): Promise<IAgendaItem[]> {
  if (items.length === 0) return [];
  if (!(await hasServerAiConsentForAll(database, [viewerUserId]))) return [];
  const owners = [...new Set(items.map((item) => ownerByItemId.get(item.id) ?? ''))];
  const consented = await serverAiConsentedAccounts(database, owners);
  return items.filter((item) => consented.has(ownerByItemId.get(item.id) ?? ''));
}

/**
 * The model's one-line summaries, importance and extra labels, merged into `items` in place,
 * for the items server AI is allowed on (`itemsAllowedForServerAi`). Best-effort: any item
 * without an answer keeps its plain labels.
 */
async function applyAgendaAi(params: {
  readonly database: Db;
  readonly viewerUserId: string;
  readonly items: IAgendaItem[];
  readonly ownerByItemId: ReadonlyMap<string, string>;
}): Promise<void> {
  const { database, viewerUserId, items, ownerByItemId } = params;
  // The model call goes where every other one goes: the Noctusoft relay when its key
  // is set, a direct vendor key only as the fallback. Never read a vendor key here.
  const agendaLlm = isAgendaAiEnabled() ? resolveLlmConfig('triage') : null;
  const agendaAI = new AgendaIntelligenceService({
    apiKey: agendaLlm?.apiKey,
    baseUrl: agendaLlm?.baseUrl,
    model: agendaLlm?.model,
    cacheTtlMs: 5 * 60 * 1000,
  });
  if (!agendaAI.isAvailable()) return;
  const aiItems = await itemsAllowedForServerAi(database, viewerUserId, items, ownerByItemId);
  if (aiItems.length === 0) return;
  const agendaLimit = await checkAiRateLimit(database, viewerUserId, 'agenda');
  if (!agendaLimit.allowed) return;

  const enhancements = await agendaAI.enhance(aiItems);
  const sentIds = new Set(aiItems.map((item) => item.id));
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (!item || !sentIds.has(item.id)) continue;
    const enh = enhancements.get(item.id);
    if (enh) {
      items[i] = {
        ...item,
        importance: enh.importance,
        labels: [...item.labels, ...enh.labels],
        aiSummary: enh.aiSummary,
      };
    }
  }
  await recordAiUsage(database, viewerUserId, 'agenda');
}

export function agendaRouter(config: IAgendaRouterConfig): Router {
  const router = Router();
  const authService = new AuthService(config.database, config.jwtSecret);
  const overridesRepo = new AgendaOverrideRepository(config.database);
  const studentRepo = new StudentRepository(config.database);

  // GET /api/agenda?from=...&to=...
  router.get(
    '/',
    authMiddleware(authService),
    asyncHandler(async (req: Request, res: Response) => {
      const userId = (req as unknown as { userId?: string }).userId ?? '';
      if (!userId) {
        throw new AuthenticationError('Unauthorized');
      }

      const from = parseDateParam(req.query['from']);
      const to = parseDateParam(req.query['to']);
      if (!from || !to) {
        throw new ValidationError('Missing from/to ISO timestamps');
      }

      const now = new Date();
      const activeSnoozes = await overridesRepo.listActiveSnoozes({ userId, now });
      const snoozeMap = new Map<string, Date>();
      for (const s of activeSnoozes) {
        snoozeMap.set(`${s.itemType}:${s.itemKey}`, s.snoozedUntil);
      }

      const students = await studentRepo.findByUserId(userId);
      const studentNameByExternalId = new Map<string, string>();
      for (const s of students) {
        if (s.studentId) studentNameByExternalId.set(s.studentId, s.name);
      }

      const visibleRows = await visibleSlcRows({
        database: config.database,
        viewerUserId: userId,
        students,
      });
      const findVisible = async (
        collection: string,
        filter: Record<string, unknown>
      ): Promise<Document[]> =>
        visibleRows.length === 0
          ? []
          : config.database
              .collection(collection)
              .find({ ...filter, deletedAt: null, $or: [...visibleRows] })
              .toArray();

      const pendingColl = config.database.collection('slc_pending_student_reconciliation');
      const linkedPending = await pendingColl
        .find({ userId, linkedStudentId: { $nin: [null, undefined, ''] } })
        .toArray();
      for (const p of linkedPending) {
        const extId = p['studentExternalId'] as string | undefined;
        const linkedId = p['linkedStudentId'] as string | undefined;
        if (extId && linkedId) {
          const student = await studentRepo.findById(linkedId);
          if (student) studentNameByExternalId.set(extId, student.name);
        }
      }

      const courseDocs = await findVisible('slc_courses', {});
      const courseMap = new Map<string, string>();
      for (const courseDoc of courseDocs) {
        const courseExternalId = courseDoc['externalId'] as string | undefined;
        const courseName = courseDoc['record']?.name as string | undefined;
        if (courseExternalId && courseName) {
          courseMap.set(courseExternalId, courseName);
        }
      }

      const itemIds: string[] = [];
      const items: IAgendaItem[] = [];
      // Whose account each item's row is kept under: the child's account owner.
      const ownerByItemId = new Map<string, string>();

      const assignmentDocs = await findVisible('slc_assignments', {
        'record.dueAt': { $gte: from.toISOString(), $lte: to.toISOString() },
      });

      for (const doc of assignmentDocs) {
        const dueAt = (doc['record']?.dueAt as string | undefined) ?? undefined;
        if (!dueAt) continue;
        const itemKey = makeAssignmentOccurrenceKey(doc, dueAt);
        const snoozedUntil = snoozeMap.get(`assignment:${itemKey}`);
        if (snoozedUntil) continue;
        const courseExternalId = doc['courseExternalId'] as string | undefined;
        const studentExternalId = doc['studentExternalId'] as string | undefined;
        const status = doc['record']?.status as AssignmentStatus | undefined;
        const pointsPossible = doc['record']?.pointsPossible as number | undefined;
        const pointsEarned = doc['record']?.pointsEarned as number | undefined;
        const isOverdue = new Date(dueAt).getTime() < now.getTime();
        const id = `assignment:${itemKey}`;
        itemIds.push(id);
        ownerByItemId.set(id, String(doc['userId'] ?? ''));
        const { labels, importance } = computeLabelsAndImportance(
          'assignment',
          isOverdue,
          status,
          undefined,
          dueAt
        );
        const studentName = studentExternalId
          ? (studentNameByExternalId.get(studentExternalId) ?? studentExternalId)
          : undefined;
        const provider =
          typeof doc['provider'] === 'string' && doc['provider'] ? doc['provider'] : undefined;
        const observedAtRaw = doc['observedAt'];
        const observedAt =
          observedAtRaw instanceof Date
            ? observedAtRaw.toISOString()
            : typeof observedAtRaw === 'string' && observedAtRaw
              ? observedAtRaw
              : undefined;
        items.push({
          id,
          type: 'assignment',
          title: doc['record']?.title ?? 'Assignment',
          timeAt: dueAt,
          studentExternalId,
          institutionExternalId: doc['institutionExternalId'] as string | undefined,
          courseExternalId,
          courseName: courseExternalId ? courseMap.get(courseExternalId) : undefined,
          studentName,
          isOverdue,
          assignmentStatus: status,
          pointsPossible,
          pointsEarned,
          labels,
          importance,
          reminders: [],
          ...(provider ? { provider } : {}),
          ...(observedAt ? { observedAt } : {}),
        });
      }

      const seriesDocs = await findVisible('slc_event_series', {});

      for (const series of seriesDocs) {
        const r = series['record'];
        const rrule = r?.recurrence?.rrule as string | undefined;
        const dtstart = r?.startsAt as string | undefined;
        const title = r?.title as string | undefined;
        const category = r?.category as EventCategory | undefined;
        if (!rrule || !dtstart) continue;

        const parsed = RRule.fromString(rrule);
        const rule = new RRule({ ...parsed.options, dtstart: new Date(dtstart) });
        const dates = rule.between(from, to, true);
        for (const d of dates) {
          const itemKey = makeOccurrenceKey(series, d);
          const snoozedUntil = snoozeMap.get(`event_occurrence:${itemKey}`);
          if (snoozedUntil) continue;
          const id = `event_occurrence:${itemKey}`;
          itemIds.push(id);
          ownerByItemId.set(id, String(series['userId'] ?? ''));
          const studentExternalId = series['studentExternalId'] as string | undefined;
          const { labels, importance } = computeLabelsAndImportance(
            'event_occurrence',
            false,
            undefined,
            category,
            d.toISOString()
          );
          const studentName = studentExternalId
            ? (studentNameByExternalId.get(studentExternalId) ?? studentExternalId)
            : undefined;
          const provider =
            typeof series['provider'] === 'string' && series['provider']
              ? series['provider']
              : undefined;
          const observedAtRaw = series['observedAt'];
          const observedAt =
            observedAtRaw instanceof Date
              ? observedAtRaw.toISOString()
              : typeof observedAtRaw === 'string' && observedAtRaw
                ? observedAtRaw
                : undefined;
          items.push({
            id,
            type: 'event_occurrence',
            title: title ?? 'Event',
            timeAt: d.toISOString(),
            studentExternalId,
            institutionExternalId: series['institutionExternalId'] as string | undefined,
            studentName,
            eventCategory: category,
            labels,
            importance,
            reminders: [],
            ...(provider ? { provider } : {}),
            ...(observedAt ? { observedAt } : {}),
          });
        }
      }

      await applyAgendaAi({
        database: config.database,
        viewerUserId: userId,
        items,
        ownerByItemId,
      });

      if (itemIds.length > 0) {
        const commLogs = await config.database
          .collection('communication_logs')
          .find({
            userId,
            relatedEntityType: 'agenda_item',
            relatedEntityId: { $in: itemIds },
          })
          .sort({ createdAt: -1 })
          .toArray();

        const remindersByItemId = new Map<string, IAgendaReminder[]>();
        for (const log of commLogs) {
          const itemId = log['relatedEntityId'] as string | undefined;
          if (!itemId) continue;
          const channel = log['channel'] as string;
          if (channel !== 'sms' && channel !== 'email') continue;
          const sentAt = log['sentAt'] ?? log['createdAt'];
          const status = log['status'] as string;
          const r: IAgendaReminder = {
            channel: channel as 'sms' | 'email',
            sentAt: sentAt instanceof Date ? sentAt.toISOString() : String(sentAt),
            status:
              status === 'failed' || status === 'bounced'
                ? 'failed'
                : status === 'delivered' || status === 'opened' || status === 'clicked'
                  ? 'delivered'
                  : 'sent',
          };
          const arr = remindersByItemId.get(itemId) ?? [];
          arr.push(r);
          remindersByItemId.set(itemId, arr);
        }

        for (let i = 0; i < items.length; i++) {
          const item = items[i];
          if (!item) continue;
          const rem = remindersByItemId.get(item.id);
          if (rem?.length) {
            (items as IAgendaItem[])[i] = { ...item, reminders: rem };
          }
        }
      }

      items.sort((a, b) => a.timeAt.localeCompare(b.timeAt));
      res.status(200).json({ success: true, data: { items } });
    })
  );

  // POST /api/agenda/snooze { itemType, itemKey, snoozedUntil, scope }
  router.post(
    '/snooze',
    authMiddleware(authService),
    asyncHandler(async (req: Request, res: Response) => {
      const userId = (req as unknown as { userId?: string }).userId ?? '';
      if (!userId) {
        throw new AuthenticationError('Unauthorized');
      }

      const { itemType, itemKey, snoozedUntil, scope } = req.body ?? {};
      if (!itemType || !itemKey || !snoozedUntil) {
        throw new ValidationError('Missing itemType/itemKey/snoozedUntil');
      }

      const until = new Date(snoozedUntil);
      if (Number.isNaN(until.getTime())) {
        throw new ValidationError('Invalid snoozedUntil');
      }

      const saved = await overridesRepo.upsertSnooze({
        userId,
        itemType,
        itemKey,
        scope: scope === 'series' ? 'series' : 'occurrence',
        snoozedUntil: until,
      });

      res
        .status(200)
        .json({ success: true, data: { snoozedUntil: saved.snoozedUntil.toISOString() } });
    })
  );

  // POST /api/agenda/remind { itemId, channel: 'sms'|'email', title?, studentName?, courseName?, timeAt?, studentId? }
  router.post(
    '/remind',
    authMiddleware(authService),
    asyncHandler(async (req: Request, res: Response) => {
      const userId = (req as unknown as { userId?: string }).userId ?? '';
      if (!userId) {
        throw new AuthenticationError('Unauthorized');
      }

      if (!config.notificationService) {
        res.status(503).json({ success: false, error: 'Reminder service not configured' });
        return;
      }

      const { itemId, channel, title, studentName, courseName, timeAt, studentId } = req.body ?? {};
      if (!itemId || typeof itemId !== 'string') {
        throw new ValidationError('Missing itemId');
      }
      if (channel !== 'sms' && channel !== 'email') {
        throw new ValidationError('channel must be sms or email');
      }

      const userRepo = new UserRepository(config.database);
      const user = await userRepo.findById(userId);
      if (!user) {
        throw new NotFoundError('User not found');
      }

      const recipient = channel === 'email' ? user.email : user.phone;
      if (!recipient) {
        throw new ValidationError(
          channel === 'email' ? 'No email on file' : 'No phone number on file'
        );
      }

      // One reminder an hour means one that went out: an attempt that failed does not count.
      const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
      const recent = await config.database.collection('communication_logs').findOne({
        userId,
        relatedEntityType: 'agenda_item',
        relatedEntityId: itemId,
        status: { $ne: 'failed' },
        createdAt: { $gte: oneHourAgo },
      });
      if (recent) {
        throw new RateLimitError('One reminder per item per hour');
      }

      // The child the item is about, when the page says and the person can see that child:
      // the reminder's history row names them.
      const aboutStudentIds = await visibleStudentIds(config.database, userId, studentId);

      const displayTitle = typeof title === 'string' && title.length > 0 ? title : 'Upcoming item';
      const parts = [displayTitle];
      if (studentName) parts.push(String(studentName));
      if (courseName) parts.push(String(courseName));
      const timeStr = timeAt ? new Date(timeAt).toLocaleString() : '';
      if (timeStr) parts.push(`Due ${timeStr}`);
      const body = `Reminder: ${parts.join(' — ')}.`;
      const subject = `Scholarmancy: ${displayTitle}`;

      // A delivery that cannot go out comes back as a result; one that broke is thrown.
      // Either way the person is told, and the attempt is kept in the history as failed.
      // A text keeps its own row (the text gate writes it and the result says `recorded`);
      // anything else is written here, once.
      const outcome = await config.notificationService
        .sendReminder(recipient, channel, subject, body, {
          triggerData: {
            title: displayTitle,
            studentName: studentName ? String(studentName) : undefined,
            courseName: courseName ? String(courseName) : undefined,
            timeAt: typeof timeAt === 'string' ? timeAt : undefined,
            ...(aboutStudentIds[0] !== undefined ? { studentId: aboutStudentIds[0] } : {}),
          },
          recipientUserId: userId,
          relatedEntityType: 'agenda_item',
          relatedEntityId: itemId,
        })
        .then((result) => ({
          failure: result.success ? null : (result.error ?? 'not_delivered'),
          recorded: result.recorded === true,
        }))
        .catch((error: unknown) => ({ failure: reasonThrown(error), recorded: false }));
      const failure = outcome.failure;

      const at = new Date();
      if (!outcome.recorded) {
        await new CommunicationLogRepository(config.database)
          .create({
            userId,
            recipientUserId: userId,
            channel,
            type: 'notification',
            subject,
            content: body,
            recipientEmail: channel === 'email' ? recipient : undefined,
            recipientPhone: channel === 'sms' ? recipient : undefined,
            ...(failure === null
              ? { status: 'sent', sentAt: at }
              : { status: 'failed', failedAt: at, failureReason: failure }),
            triggeredBy: 'user_action',
            templateName: `${channel}_agenda_remind`,
            kind: 'reminder',
            ...(aboutStudentIds.length > 0 ? { studentIds: aboutStudentIds } : {}),
            relatedEntityType: 'agenda_item',
            relatedEntityId: itemId,
            createdAt: at,
          })
          .catch((error: unknown) => {
            // The answer follows what happened to the reminder, not to its history row:
            // "failed" for one that went out would invite a second.
            logger.warn(
              {
                error: error instanceof Error ? error.name : 'unknown',
                channel,
                sent: failure === null,
              },
              'reminder history row could not be written'
            );
          });
      }

      if (failure !== null) {
        const notSent = reminderNotSent(failure);
        res.status(notSent.status).json({ success: false, error: notSent.message });
        return;
      }

      res.status(200).json({ success: true, data: { sentAt: at.toISOString(), channel } });
    })
  );

  return router;
}
