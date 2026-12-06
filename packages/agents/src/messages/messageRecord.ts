import {
  AlertType,
  WEEKLY_REVIEW_PUSH_TYPE,
  isMessageKind,
  maskEmail,
  maskPhone,
  type INotificationPayload,
  type MessageKind,
} from '@scholaracle/contracts';
import type { ICommunicationLogData } from '@scholaracle/database';
import { logger } from '../logger';
import { AGENDA_REMINDER_TRIGGER } from '../sms/alertSmsTemplates';

/** The one thing a message history needs from the log repository. */
export interface IMessageLogWriter {
  create(log: ICommunicationLogData): Promise<unknown>;
}

/** `triggerType` of a ladder reminder or a nudge (see guidance/ReminderNotificationSink). */
const ASSIGNMENT_REMINDER_TRIGGER = 'assignment_reminder';

const ALERT_TYPES: ReadonlySet<string> = new Set(Object.values(AlertType));

function recordOf(value: unknown): Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null
    ? (value as Readonly<Record<string, unknown>>)
    : {};
}

/**
 * What a queued message is in its recipient's history. An explicit `messageKind` wins (a
 * nudge and a ladder reminder share one trigger); otherwise the trigger decides. Missing work
 * for several assignments at once (`missingCount` 2 or more) is a summary, not one alert.
 */
export function messageKindOf(message: {
  readonly triggerType: string;
  readonly triggerData?: unknown;
  readonly messageKind?: string;
}): MessageKind {
  if (isMessageKind(message.messageKind)) return message.messageKind;
  const trigger = message.triggerType;
  if (trigger === AlertType.MISSING_ASSIGNMENT) {
    const count = recordOf(message.triggerData)['missingCount'];
    return typeof count === 'number' && count >= 2 ? 'missing_summary' : 'alert';
  }
  if (trigger === ASSIGNMENT_REMINDER_TRIGGER || trigger === AGENDA_REMINDER_TRIGGER) {
    return 'reminder';
  }
  if (trigger === WEEKLY_REVIEW_PUSH_TYPE) return 'weekly_review';
  if (ALERT_TYPES.has(trigger)) return 'alert';
  return 'other';
}

const STUDENT_ID = /^[a-f0-9]{24}$/i;

/**
 * The student ids among `candidates`, once each. Anything that is not a student's Mongo id
 * (an empty string, the `reminder` placeholder, undefined) is left out.
 */
export function studentIdsOf(...candidates: readonly unknown[]): string[] {
  const out: string[] = [];
  for (const candidate of candidates.flat()) {
    if (typeof candidate === 'string' && STUDENT_ID.test(candidate) && !out.includes(candidate)) {
      out.push(candidate);
    }
  }
  return out;
}

/** An address as a row key when there is no account: never the address itself. */
export function maskedContact(address: string): string {
  const trimmed = address.trim();
  return trimmed.includes('@') ? maskEmail(trimmed) : maskPhone(trimmed);
}

/** How one delivery attempt ended, as the history keeps it. */
export interface IDeliveryOutcome {
  readonly success: boolean;
  /** Why it was not delivered: a code or a short reason. */
  readonly error?: string;
  readonly messageId?: string;
}

type RecordedChannel = 'email' | 'sms' | 'push';

/**
 * The history row for one queued message on one channel, for the person it went to.
 *
 * `payload.userId` is where it went (an email address or phone number; for a push, the
 * account). `payload.recipientUserId` is that person's account when the address is theirs.
 * A message to an address with no account (a child's alert address) is kept under the
 * masked address and is in nobody's "Messages to you".
 */
export function deliveryRecord(
  payload: INotificationPayload,
  channel: RecordedChannel,
  outcome: IDeliveryOutcome,
  at: Date = new Date()
): ICommunicationLogData {
  const recipientUserId =
    payload.recipientUserId ?? (channel === 'push' && payload.userId ? payload.userId : undefined);
  const data = recordOf(payload.triggerData);
  const studentIds = studentIdsOf(payload.studentId, data['studentId']);
  const alertId = typeof data['alertId'] === 'string' ? data['alertId'] : undefined;
  const related =
    payload.relatedEntityType && payload.relatedEntityId
      ? { relatedEntityType: payload.relatedEntityType, relatedEntityId: payload.relatedEntityId }
      : studentIds[0] !== undefined
        ? { relatedEntityType: 'student', relatedEntityId: studentIds[0] }
        : {};
  return {
    userId: recipientUserId ?? maskedContact(payload.userId),
    ...(recipientUserId !== undefined ? { recipientUserId } : {}),
    channel,
    type: 'notification',
    subject: payload.subject,
    content: payload.body,
    ...(channel === 'email' ? { recipientEmail: payload.userId } : {}),
    ...(channel === 'sms' ? { recipientPhone: payload.userId } : {}),
    ...(outcome.success
      ? { status: 'sent' as const, sentAt: at }
      : {
          status: 'failed' as const,
          failedAt: at,
          failureReason: outcome.error ?? 'not_delivered',
        }),
    triggeredBy: 'system',
    templateName: `${channel}_${payload.triggerType}`,
    kind: messageKindOf(payload),
    ...(studentIds.length > 0 ? { studentIds } : {}),
    ...(alertId !== undefined ? { alertId } : {}),
    ...related,
    ...(outcome.success && outcome.messageId ? { providerId: outcome.messageId } : {}),
    createdAt: at,
  };
}

/**
 * Writes rows to the message history. A row that cannot be written is logged (its kind,
 * never its address) and goes no further: the message has gone out by then, and a failure
 * here must not make anybody send it again.
 */
export class MessageRecorder {
  constructor(private readonly _log: IMessageLogWriter) {}

  /** @returns whether the row was written */
  public async record(row: ICommunicationLogData): Promise<boolean> {
    try {
      await this._log.create(row);
      return true;
    } catch (error: unknown) {
      logger.warn(
        {
          error: error instanceof Error ? error.name : 'unknown',
          channel: row.channel,
          kind: row.kind,
        },
        'message history row could not be written'
      );
      return false;
    }
  }

  /** The row for one queued message on one channel (see `deliveryRecord`). */
  public recordDelivery(
    payload: INotificationPayload,
    channel: RecordedChannel,
    outcome: IDeliveryOutcome
  ): Promise<boolean> {
    return this.record(deliveryRecord(payload, channel, outcome));
  }
}
