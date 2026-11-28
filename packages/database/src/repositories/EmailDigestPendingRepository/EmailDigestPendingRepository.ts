import type { Collection, Db, Filter } from 'mongodb';
import { ObjectId } from 'mongodb';

export interface IEmailDigestPendingItem {
  readonly _id?: string;
  readonly userId: string;
  readonly recipientEmail: string;
  readonly alertType: string;
  readonly severity: string;
  readonly subject: string;
  readonly body: string;
  readonly studentName?: string;
  readonly courseName?: string;
  readonly assignmentTitle?: string;
  readonly dashboardUrl?: string;
  /** When set, digest tone is adjusted for parent vs student. */
  readonly recipientType?: 'parent' | 'student';
  /** Deep-link fields for clickable email content. */
  readonly studentId?: string;
  readonly courseExternalId?: string;
  readonly assignmentExternalId?: string;
  readonly createdAt: Date;
  /** When true, the email is generated and stored in history but not actually sent. */
  readonly preview?: boolean;
}

const COLLECTION_NAME = 'email_digest_pending';

type EmailDigestPendingDoc = Omit<IEmailDigestPendingItem, '_id'> & { _id?: ObjectId };

/**
 * Repository for pending email digest items. Used to batch alert emails into one daily message per recipient.
 */
export class EmailDigestPendingRepository {
  private readonly _collection: Collection<EmailDigestPendingDoc>;

  constructor(database: Db) {
    this._collection = database.collection<EmailDigestPendingDoc>(COLLECTION_NAME);
  }

  /** Append one alert to a recipient's digest queue. */
  async add(item: IEmailDigestPendingItem): Promise<void> {
    await this._collection.insertOne({
      userId: item.userId,
      recipientEmail: item.recipientEmail,
      alertType: item.alertType,
      severity: item.severity,
      subject: item.subject,
      body: item.body,
      studentName: item.studentName,
      courseName: item.courseName,
      assignmentTitle: item.assignmentTitle,
      dashboardUrl: item.dashboardUrl,
      recipientType: item.recipientType,
      studentId: item.studentId,
      courseExternalId: item.courseExternalId,
      assignmentExternalId: item.assignmentExternalId,
      createdAt: item.createdAt ?? new Date(),
      preview: item.preview,
    });
  }

  /** Get all pending items for a user (one per alert), ordered by createdAt. */
  async findByUserId(userId: string): Promise<readonly IEmailDigestPendingItem[]> {
    const docs = await this._collection.find({ userId }).sort({ createdAt: 1 }).toArray();
    return docs.map((d) => ({
      ...(d._id ? { _id: d._id.toString() } : {}),
      userId: d.userId,
      recipientEmail: d.recipientEmail,
      alertType: d.alertType,
      severity: d.severity,
      subject: d.subject,
      body: d.body,
      studentName: d.studentName,
      courseName: d.courseName,
      assignmentTitle: d.assignmentTitle,
      dashboardUrl: d.dashboardUrl,
      recipientType: d.recipientType,
      studentId: d.studentId,
      courseExternalId: d.courseExternalId,
      assignmentExternalId: d.assignmentExternalId,
      createdAt: d.createdAt,
      preview: d.preview,
    }));
  }

  /** Remove all pending items for a user after sending the digest. */
  async deleteByUserId(userId: string): Promise<number> {
    const result = await this._collection.deleteMany({ userId });
    return result.deletedCount;
  }

  /** Remove only the pending items that were sent. */
  async deleteByIds(ids: readonly string[]): Promise<number> {
    const objectIds = ids.filter((id) => ObjectId.isValid(id)).map((id) => new ObjectId(id));
    if (objectIds.length === 0) return 0;
    const result = await this._collection.deleteMany({
      _id: { $in: objectIds },
    } as Filter<EmailDigestPendingDoc>);
    return result.deletedCount;
  }

  /** Get distinct userIds that have pending items (for digest flush job). */
  async getDistinctUserIds(): Promise<string[]> {
    const ids = await this._collection.distinct('userId', {});
    return ids as string[];
  }
}
