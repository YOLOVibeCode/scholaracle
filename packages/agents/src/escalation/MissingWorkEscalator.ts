/**
 * The escalation rule: text a parent at once about missing work, even when they keep their
 * texts for the daily summary, but only when it is serious:
 *
 * 1. `ESCALATION_MIN_NEW` or more items newly missing for one child in one react after a sync
 *    (the react records an event, `recordEscalationEvents`), or
 * 2. an item still missing `ESCALATION_STILL_MISSING_SCHOOL_DAYS` school days after it first
 *    went missing (the person's school days and time zone; weekends and days off do not count).
 *
 * One text per person per child per day at most, whoever else has been texted: the day is
 * taken (`MissingEscalationRepository.claimDay`, a unique row) before the text is sent, so two
 * workers never both send. It never goes in the person's quiet hours: it waits for the
 * morning, up to `ESCALATION_MAX_LATE_MS`. Every text is a message record
 * (`kind: 'missing_summary'`) written by the text gate under the id its short link opens.
 * The daily summary is not touched: it still counts the same work at its own time.
 */

import { ObjectId, type Db } from 'mongodb';
import {
  AlertType,
  ESCALATION_MAX_EVENT_ITEMS,
  ESCALATION_MIN_NEW,
  ESCALATION_STILL_MISSING_SCHOOL_DAYS,
} from '@scholaracle/contracts';
import {
  MissingEscalationRepository,
  StudentRepository,
  type IMissingEscalationEvent,
  type IMissingEscalationItem,
  type Student,
} from '@scholaracle/database';
import { resolveAllAlertRecipients } from '../recipient-resolver';
import { SmsNotSentError, type GuardedSmsSender } from '../sms/GuardedSmsSender';
import { textNotBefore, type ITextQuietHoursAccount } from '../sms/textQuietHours';
import { logger } from '../logger';
import { buildEscalationSmsBody } from '../textSummary/textSummaryText';
import {
  isNewMissingWork,
  loadChildMissingWork,
  missingWorkKey,
  summaryChildOf,
  type INewMissingWork,
} from '../textSummary/textSummaryPayload';
import { messageRecordPath, type IShortLinkMaker } from '../textSummary/MissingSummaryTextComposer';
import { DEFAULT_SCHOOL_DAYS, localYmd, schoolDaysBetween, validZone } from './schoolDays';

/** How late after the sync an escalation may still go out (quiet hours can hold it overnight). */
export const ESCALATION_MAX_LATE_MS = 16 * 60 * 60 * 1000;
/** After a send that did not go through, how long that person-and-child waits. */
export const ESCALATION_RETRY_WAIT_MS = 15 * 60 * 1000;
/** Rule 2 looks at a person's child at most this often (it changes only with a sync). */
export const ESCALATION_RECHECK_MS = 2 * 60 * 60 * 1000;
/** Rule 2 looks at alerts raised within this long: older missing work is not news. */
const STILL_MISSING_LOOKBACK_MS = 30 * 24 * 60 * 60 * 1000;
/** An alert younger than this cannot be two school days old, whatever the zone. */
const MIN_ALERT_AGE_MS = 36 * 60 * 60 * 1000;

const JOB = 'missing-escalation';

type AccountDoc = ITextQuietHoursAccount & {
  readonly _id: ObjectId;
  readonly isSuspended?: boolean;
  readonly preferences?: ITextQuietHoursAccount['preferences'] & {
    readonly notifications?: {
      readonly digestSchedule?: { readonly schoolDays?: readonly string[] };
    };
  };
};

/** An adult who gets this child's missing-work texts, and the number it goes to. */
export interface IEscalationRecipient {
  readonly userId: string;
  readonly phone: string;
}

/**
 * The adults who get text alerts for this child, as the alert resolver decides it (the owner by
 * their account's texts, a shared adult by their own account and number, nobody who turned
 * texts off or left missing work out of their alert types). How they chose to hear
 * (`now`, `digest`, unset) does not matter: an escalation is for all of them.
 */
export async function escalationRecipientsOf(
  database: Db,
  studentId: string
): Promise<IEscalationRecipient[]> {
  const people = await resolveAllAlertRecipients(studentId, database);
  const out = new Map<string, IEscalationRecipient>();
  for (const person of people) {
    if (person.recipientType === 'student') continue;
    const userId = person.userId ?? '';
    const phone = person.parentPhone ?? '';
    if (userId === '' || phone === '' || out.has(userId)) continue;
    const types = person.alertTypes;
    if (types && types.length > 0 && !types.includes(AlertType.MISSING_ASSIGNMENT)) continue;
    out.set(userId, { userId, phone });
  }
  return [...out.values()];
}

/** The alert's newly missing items, as an event keeps them. */
export function escalationItemsOf(
  items: readonly Record<string, unknown>[]
): IMissingEscalationItem[] {
  return items.slice(0, ESCALATION_MAX_EVENT_ITEMS).map((item) => {
    const externalId = item['externalId'];
    const dueAt = item['dueAt'];
    const title = item['title'] ?? item['assignment'];
    return {
      title: typeof title === 'string' ? title : '',
      ...(typeof externalId === 'string' && externalId !== '' ? { externalId } : {}),
      ...(typeof dueAt === 'string' ? { dueAt } : {}),
    };
  });
}

/**
 * Rule 1's trigger, called by the react for each child's newly missing work: records an event
 * when there are `ESCALATION_MIN_NEW` or more. Never throws: the react must not fail over it.
 */
export async function recordEscalationEvent(
  database: Db,
  input: {
    readonly studentId: string;
    readonly items: readonly Record<string, unknown>[];
    readonly at: Date;
  }
): Promise<boolean> {
  if (input.items.length < ESCALATION_MIN_NEW) return false;
  try {
    await new MissingEscalationRepository(database).recordEvent({
      studentId: input.studentId,
      newCount: input.items.length,
      items: escalationItemsOf(input.items),
      at: input.at,
    });
    return true;
  } catch (error: unknown) {
    logger.warn(
      { job: JOB, error: error instanceof Error ? error.name : 'unknown' },
      'escalation event not recorded'
    );
    return false;
  }
}

function freshOf(items: readonly IMissingEscalationItem[]): INewMissingWork {
  const externalIds = new Set<string>();
  const keys = new Set<string>();
  for (const item of items) {
    if (item.externalId !== undefined) externalIds.add(item.externalId);
    keys.add(missingWorkKey(item.title, item.dueAt));
  }
  return { externalIds, keys };
}

export interface IEscalationTally {
  readonly sent: number;
  /** Held by quiet hours: tried again after them. */
  readonly held: number;
  /** Not sent and tried again later. */
  readonly waiting: number;
}

type Outcome = 'sent' | 'held' | 'waiting' | 'nothing' | 'taken' | 'dropped';

export class MissingWorkEscalator {
  private readonly _repo: MissingEscalationRepository;
  private readonly _students: StudentRepository;
  private readonly _notBefore = new Map<string, number>();
  private readonly _checkedAt = new Map<string, number>();

  constructor(
    private readonly _database: Db,
    private readonly _sender: GuardedSmsSender,
    private readonly _links: IShortLinkMaker
  ) {
    this._repo = new MissingEscalationRepository(_database);
    this._students = new StudentRepository(_database);
  }

  /** One pass: rule 1's waiting events, then rule 2 over children with old missing alerts. */
  public async sweep(now: Date = new Date()): Promise<IEscalationTally> {
    const tally = { sent: 0, held: 0, waiting: 0 };
    const count = (outcome: Outcome): void => {
      if (outcome === 'sent') tally.sent += 1;
      else if (outcome === 'held') tally.held += 1;
      else if (outcome === 'waiting') tally.waiting += 1;
    };

    const events = await this._repo.findSince(new Date(now.getTime() - ESCALATION_MAX_LATE_MS));
    for (const event of events) {
      try {
        const student = await this._students.findById(event.studentId);
        if (student === null) continue;
        for (const person of await escalationRecipientsOf(this._database, event.studentId)) {
          if (event.handledBy.includes(person.userId)) continue;
          const outcome = await this._attempt(person, student, now, event);
          count(outcome);
          if (outcome !== 'held' && outcome !== 'waiting') {
            await this._repo.markHandled(event.id, person.userId);
          }
        }
      } catch (error: unknown) {
        tally.waiting += 1;
        logger.warn(
          { job: JOB, error: error instanceof Error ? error.name : 'unknown' },
          'escalation event not dealt with: it waits for the next pass'
        );
      }
    }

    for (const studentId of await this._studentsWithOldMissingAlerts(now)) {
      try {
        const student = await this._students.findById(studentId);
        if (student === null) continue;
        for (const person of await escalationRecipientsOf(this._database, studentId)) {
          count(await this._attempt(person, student, now, undefined));
        }
      } catch (error: unknown) {
        tally.waiting += 1;
        logger.warn(
          { job: JOB, error: error instanceof Error ? error.name : 'unknown' },
          'escalation check not done: it waits for the next pass'
        );
      }
    }
    return tally;
  }

  private async _studentsWithOldMissingAlerts(now: Date): Promise<string[]> {
    const rows = await this._database
      .collection('alerts')
      .aggregate<{ _id: string }>([
        {
          $match: {
            type: AlertType.MISSING_ASSIGNMENT,
            'relatedData.baseline': { $ne: true },
            createdAt: {
              $gte: new Date(now.getTime() - STILL_MISSING_LOOKBACK_MS),
              $lte: new Date(now.getTime() - MIN_ALERT_AGE_MS),
            },
          },
        },
        { $group: { _id: '$studentId' } },
      ])
      .toArray();
    return rows
      .map((row) => row._id)
      .filter((id) => typeof id === 'string' && ObjectId.isValid(id));
  }

  /** The work that went missing at least N school days ago, by the person's own calendar. */
  private async _stillMissing(
    student: Student,
    zone: string,
    schoolDays: readonly string[],
    now: Date
  ): Promise<INewMissingWork> {
    const studentId = student._id?.toString() ?? '';
    const externalIds = new Set<string>();
    const keys = new Set<string>();
    const alerts = await this._database
      .collection('alerts')
      .find(
        {
          userId: student.dataUserId(),
          studentId,
          type: AlertType.MISSING_ASSIGNMENT,
          'relatedData.baseline': { $ne: true },
          createdAt: { $gte: new Date(now.getTime() - STILL_MISSING_LOOKBACK_MS) },
        },
        { projection: { relatedData: 1, createdAt: 1 } }
      )
      .toArray();
    const today = localYmd(now, zone);
    for (const alert of alerts) {
      const createdAt = alert['createdAt'];
      if (!(createdAt instanceof Date)) continue;
      const days = schoolDaysBetween(localYmd(createdAt, zone), today, schoolDays);
      if (days < ESCALATION_STILL_MISSING_SCHOOL_DAYS) continue;
      const data = (alert['relatedData'] ?? {}) as Record<string, unknown>;
      const externalId = data['externalId'];
      if (typeof externalId === 'string' && externalId !== '') externalIds.add(externalId);
      keys.add(missingWorkKey(data['title'] ?? data['assignment'], data['dueAt']));
    }
    return { externalIds, keys };
  }

  private async _attempt(
    person: IEscalationRecipient,
    student: Student,
    now: Date,
    event: IMissingEscalationEvent | undefined
  ): Promise<Outcome> {
    const studentId = student._id?.toString() ?? '';
    const key = `${person.userId}:${studentId}`;
    if ((this._notBefore.get(key) ?? 0) > now.getTime()) return 'waiting';
    if (!ObjectId.isValid(person.userId)) return 'nothing';
    const account = (await this._database.collection('users').findOne(
      { _id: new ObjectId(person.userId) },
      {
        projection: {
          timezone: 1,
          isSuspended: 1,
          'preferences.notifications.quietHours': 1,
          'preferences.notifications.digestSchedule.schoolDays': 1,
        },
      }
    )) as unknown as AccountDoc | null;
    if (account === null || account.isSuspended === true) return 'nothing';
    // Never at night, whatever the person lets through for urgent alerts: it waits for morning.
    if (textNotBefore(account, 'info', now) !== null) return 'held';

    const zone = validZone(account.timezone);
    const saved = account.preferences?.notifications?.digestSchedule?.schoolDays;
    const schoolDays = Array.isArray(saved) ? saved : DEFAULT_SCHOOL_DAYS;
    const day = localYmd(now, zone);
    if (await this._repo.isDayClaimed(person.userId, studentId, day)) return 'taken';
    // Rule 2 only changes with a sync: not looked at again for a while when it found nothing.
    if (
      event === undefined &&
      (this._checkedAt.get(key) ?? 0) + ESCALATION_RECHECK_MS > now.getTime()
    ) {
      return 'nothing';
    }

    const missing = await loadChildMissingWork(this._database, student, now);
    if (missing.length === 0) {
      if (event === undefined) this._checkedAt.set(key, now.getTime());
      return 'nothing';
    }

    let newNow = 0;
    let freshForRecord: INewMissingWork = { externalIds: new Set(), keys: new Set() };
    if (event !== undefined) {
      freshForRecord = freshOf(event.items);
      const listed = missing.filter((work) => isNewMissingWork(work, freshForRecord)).length;
      // The event keeps only some of the items when there were very many.
      newNow =
        event.items.length < event.newCount ? Math.min(event.newCount, missing.length) : listed;
    }
    const rule1 = newNow >= ESCALATION_MIN_NEW;

    let stillMissing = 0;
    if (!rule1) {
      const old = await this._stillMissing(student, zone, schoolDays, now);
      stillMissing = missing.filter((work) => isNewMissingWork(work, old)).length;
      if (event === undefined) this._checkedAt.set(key, now.getTime());
    }
    if (!rule1 && stillMissing === 0) return 'nothing';

    // Take the day first: a second worker, or a retry, must not text this person twice.
    if (!(await this._repo.claimDay(person.userId, studentId, day, now))) return 'taken';

    const child = summaryChildOf(
      student,
      missing,
      rule1 ? freshForRecord : { externalIds: new Set(), keys: new Set() }
    );
    try {
      const logId = new ObjectId().toHexString();
      const link = await this._links.createShortLink({
        recipientUserId: person.userId,
        targetPath: messageRecordPath(logId),
        kind: 'missing_summary',
        signIn: true,
      });
      const body = buildEscalationSmsBody(
        {
          name: student.name,
          missingTotal: child.missingTotal,
          missingNew: rule1 ? newNow : stillMissing,
        },
        link.url,
        rule1
          ? { kind: 'many_new' }
          : { kind: 'still_missing', schoolDays: ESCALATION_STILL_MISSING_SCHOOL_DAYS }
      );
      await this._sender.sendTransactional(person.phone, body, {
        userId: person.userId,
        recipientUserId: person.userId,
        studentIds: [studentId],
        kind: 'missing_summary',
        subject: 'Missing work',
        templateName: 'sms_missing_escalation',
        triggeredBy: 'scheduled',
        logId,
        summary: { generatedAt: now.toISOString(), children: [child] },
      });
    } catch (error: unknown) {
      const reason = error instanceof SmsNotSentError ? error.reason : 'unexpected_error';
      if (error instanceof SmsNotSentError && error.kind === 'recipient') {
        // This number cannot be texted: the day stays taken, nothing more is tried today.
        logger.warn({ job: JOB, reason }, 'escalation dropped: this number cannot be texted');
        return 'dropped';
      }
      await this._repo.releaseDay(person.userId, studentId, day);
      this._notBefore.set(key, now.getTime() + ESCALATION_RETRY_WAIT_MS);
      logger.warn({ job: JOB, reason }, 'escalation not sent: it waits for the next attempt');
      return 'waiting';
    }
    return 'sent';
  }
}
