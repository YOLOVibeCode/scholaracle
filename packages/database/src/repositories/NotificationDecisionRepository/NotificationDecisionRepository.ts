import type { Collection, Db } from 'mongodb';

export const NOTIFICATION_DECISIONS_COLLECTION = 'notification_decisions';

/** How long a decision is kept: long enough to answer "why did I get this last week?". */
export const NOTIFICATION_DECISION_TTL_DAYS = 60;

/** `all`: the decision was about the person, not one channel (the alert type is not for them). */
export type NotificationDecisionChannel = 'email' | 'sms' | 'push' | 'in_app' | 'all';

/**
 * What the router did with one alert for one person on one channel:
 *  - `queued`  goes out now;
 *  - `held`    goes out later (`until`), at the end of their quiet hours;
 *  - `digest`  kept for their digest instead of going out on its own;
 *  - `skipped` not sent at all.
 */
export type NotificationDecisionOutcome = 'queued' | 'held' | 'digest' | 'skipped';

export type NotificationDecisionReason =
  | 'sent'
  | 'quiet-hours'
  | 'child-digest'
  | 'account-digest'
  | 'type-not-for-student'
  | 'type-not-for-parent'
  | 'type-not-chosen'
  | 'no-email-address'
  | 'no-text-number-or-consent'
  | 'texts-unavailable'
  | 'push-not-chosen'
  | 'push-kept-for-digest';

/** One decision. Carries no name, address, number or message text: ids and codes only. */
export interface INotificationDecision {
  readonly studentId: string;
  readonly alertType: string;
  readonly severity: string;
  readonly recipientKind: 'parent' | 'student';
  /** The person's account, when they have one. */
  readonly recipientUserId?: string;
  readonly channel: NotificationDecisionChannel;
  readonly outcome: NotificationDecisionOutcome;
  readonly reason: NotificationDecisionReason;
  /** For `held`: when it may go. */
  readonly until?: Date;
  readonly at: Date;
}

interface INotificationDecisionDocument extends INotificationDecision {
  readonly expiresAt: Date;
}

/** Where the notification router writes its decisions; failures never stop a delivery. */
export interface INotificationDecisionRecorder {
  record(decision: INotificationDecision): Promise<void>;
}

export interface INotificationDecisionReader {
  /** A child's decisions, newest first. */
  listForStudent(
    studentId: string,
    since: Date,
    limit?: number
  ): Promise<readonly INotificationDecision[]>;
}

export class NotificationDecisionRepository
  implements INotificationDecisionRecorder, INotificationDecisionReader
{
  private readonly _collection: Collection<INotificationDecisionDocument>;

  constructor(database: Db) {
    this._collection = database.collection<INotificationDecisionDocument>(
      NOTIFICATION_DECISIONS_COLLECTION
    );
  }

  async record(decision: INotificationDecision): Promise<void> {
    const expiresAt = new Date(
      decision.at.getTime() + NOTIFICATION_DECISION_TTL_DAYS * 24 * 60 * 60 * 1000
    );
    await this._collection.insertOne({ ...decision, expiresAt });
  }

  async listForStudent(
    studentId: string,
    since: Date,
    limit = 200
  ): Promise<readonly INotificationDecision[]> {
    const docs = await this._collection
      .find({ studentId, at: { $gte: since } }, { projection: { _id: 0, expiresAt: 0 } })
      .sort({ at: -1 })
      .limit(limit)
      .toArray();
    return docs as unknown as readonly INotificationDecision[];
  }
}
