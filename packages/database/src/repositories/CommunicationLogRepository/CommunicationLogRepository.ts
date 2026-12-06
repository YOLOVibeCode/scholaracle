import type { Db, Collection, Filter } from 'mongodb';
import { ObjectId } from 'mongodb';
import {
  MESSAGE_CHANNELS,
  MESSAGE_RECORD_RETENTION_DAYS,
  type MessageKind,
} from '@scholaracle/contracts';
import {
  CommunicationLog,
  type ICommunicationLogData,
  type CommunicationChannel,
  type CommunicationStatus,
  type CommunicationType,
} from '../../models/CommunicationLog';
import { maskCommunicationLogData } from '../../utils/maskCommunicationLogData';

export interface IPaginatedLogs {
  readonly logs: readonly CommunicationLog[];
  readonly total: number;
}

/** One page of a person's own messages, newest first. */
export interface IRecipientMessagesPage {
  readonly logs: readonly CommunicationLog[];
  /** Pass back as `cursor` for the next (older) page; null when there is none. */
  readonly nextCursor: string | null;
}

export interface IRecipientMessagesQuery {
  /** From the previous page's `nextCursor`. A cursor that does not parse starts at the top. */
  readonly cursor?: string;
  readonly limit: number;
  /** Only messages about this child (the caller checks the reader may see the child). */
  readonly studentId?: string;
  readonly channel?: CommunicationChannel;
  readonly kind?: MessageKind;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** When a row written at `createdAt` is removed: MESSAGE_RECORD_RETENTION_DAYS later. */
export function communicationLogExpiry(createdAt: Date): Date {
  return new Date(createdAt.getTime() + MESSAGE_RECORD_RETENTION_DAYS * DAY_MS);
}

type LogDocument = ICommunicationLogData & { _id?: ObjectId };

/**
 * The rows that are this person's own messages: those sent to their account
 * (`recipientUserId`), and rows written before recipients were recorded that are kept under
 * their account (`userId`, with no recipient and no kind). A newer row with no recipient is
 * not theirs even when `userId` names them: it is a message they caused (an invitation, a
 * child's sign-in link) that went to somebody else. Staff rows (`triggeredBy: 'admin'`)
 * recorded a mailing that sent nothing and are left out.
 */
export function ownMessagesFilter(userId: string): Filter<LogDocument> {
  return {
    $or: [
      { recipientUserId: userId },
      {
        userId,
        recipientUserId: { $exists: false },
        kind: { $exists: false },
        triggeredBy: { $ne: 'admin' },
      },
    ],
  };
}

/** Rows about this child: by `studentIds`, or the older `relatedEntity` pair. */
function aboutStudentFilter(studentId: string): Filter<LogDocument> {
  return {
    $or: [{ studentIds: studentId }, { relatedEntityType: 'student', relatedEntityId: studentId }],
  };
}

interface ICursor {
  readonly createdAt: Date;
  readonly id: ObjectId;
}

function encodeCursor(log: LogDocument & { createdAt?: Date }): string | null {
  if (!log._id || !(log.createdAt instanceof Date)) return null;
  return Buffer.from(`${log.createdAt.getTime()}:${log._id.toHexString()}`, 'utf8').toString(
    'base64url'
  );
}

function decodeCursor(raw: string | undefined): ICursor | null {
  if (raw === undefined || raw === '') return null;
  const text = Buffer.from(raw, 'base64url').toString('utf8');
  const match = /^(\d{1,15}):([a-f0-9]{24})$/.exec(text);
  if (!match) return null;
  return { createdAt: new Date(Number(match[1])), id: new ObjectId(match[2]) };
}

/**
 * The statuses a provider callback may move a row from, by the status it reports. Callbacks
 * arrive out of order (`sent` after `delivered`), so a row never goes back: `delivered` is
 * final, and a failure does not undo a delivery that was already confirmed.
 */
const STATUS_MAY_FOLLOW: Readonly<
  Partial<Record<CommunicationStatus, readonly CommunicationStatus[]>>
> = {
  pending: ['pending'],
  sent: ['pending', 'sent'],
  delivered: ['pending', 'sent', 'failed', 'bounced', 'delivered'],
  failed: ['pending', 'sent', 'failed'],
  bounced: ['pending', 'sent', 'bounced'],
};

export interface ICommunicationLogReader {
  findById(id: string): Promise<CommunicationLog | null>;
  findByIdAndUserId(id: string, userId: string): Promise<CommunicationLog | null>;
  findByUserId(userId: string): Promise<readonly CommunicationLog[]>;
  findByUserIdPaginated(
    userId: string,
    options: {
      status?: CommunicationStatus;
      channel?: CommunicationChannel;
      page: number;
      limit: number;
    }
  ): Promise<IPaginatedLogs>;
  findByStudentPaginated(
    studentId: string,
    options: {
      status?: CommunicationStatus;
      channel?: CommunicationChannel;
      page: number;
      limit: number;
    }
  ): Promise<IPaginatedLogs>;
  findOwnAboutStudentPaginated(
    userId: string,
    studentId: string,
    options: {
      status?: CommunicationStatus;
      channel?: CommunicationChannel;
      page: number;
      limit: number;
    }
  ): Promise<IPaginatedLogs>;
  findOwnById(id: string, userId: string): Promise<CommunicationLog | null>;
  findOwnPage(userId: string, query: IRecipientMessagesQuery): Promise<IRecipientMessagesPage>;
  filterByChannel(channel: CommunicationChannel): Promise<readonly CommunicationLog[]>;
  filterByType(type: CommunicationType): Promise<readonly CommunicationLog[]>;
}

export interface ICommunicationLogWriter {
  create(logData: ICommunicationLogData): Promise<CommunicationLog>;
  updateDeliveryStatus(id: string, status: CommunicationStatus): Promise<boolean>;
  updateDeliveryStatusByProviderId(
    providerId: string,
    status: CommunicationStatus,
    failureReason?: string
  ): Promise<boolean>;
  deleteByUserId(userId: string): Promise<number>;
  deleteByRecipientUserId(userId: string): Promise<number>;
}

export interface ICommunicationLogRepository
  extends ICommunicationLogReader, ICommunicationLogWriter {}

/**
 * Repository for CommunicationLog model operations.
 */
export class CommunicationLogRepository
  implements ICommunicationLogReader, ICommunicationLogWriter
{
  private readonly _collection: Collection<LogDocument>;

  constructor(database: Db) {
    this._collection = database.collection<LogDocument>('communication_logs');
  }

  /**
   * Create a new communication log entry.
   *
   * @param logData - Communication log data
   * @returns Created log
   */
  public async create(logData: ICommunicationLogData): Promise<CommunicationLog> {
    const { id, ...masked } = maskCommunicationLogData(logData);
    const createdAt = masked.createdAt ?? new Date();
    const document: LogDocument = {
      // A preassigned id is the one the message already links to; anything else is ignored.
      ...(id !== undefined && /^[a-f0-9]{24}$/i.test(id) ? { _id: new ObjectId(id) } : {}),
      ...masked,
      createdAt,
      expiresAt: masked.expiresAt ?? communicationLogExpiry(createdAt),
    };

    const result = await this._collection.insertOne(document);
    return new CommunicationLog(document, result.insertedId);
  }

  /**
   * Find communication log by ID.
   *
   * @param id - Log ID
   * @returns Log or null if not found
   */
  public async findById(id: string): Promise<CommunicationLog | null> {
    const objectId = new ObjectId(id);
    const document = await this._collection.findOne({ _id: objectId });

    if (!document || !document._id) {
      return null;
    }

    return new CommunicationLog(document, document._id);
  }

  /**
   * Find all communication logs for a user.
   *
   * @param userId - User ID
   * @returns Array of logs
   */
  public async findByIdAndUserId(id: string, userId: string): Promise<CommunicationLog | null> {
    const objectId = new ObjectId(id);
    const document = await this._collection.findOne({ _id: objectId, userId });
    if (!document || !document._id) return null;
    return new CommunicationLog(document, document._id);
  }

  public async findByUserIdPaginated(
    userId: string,
    options: {
      status?: CommunicationStatus;
      channel?: CommunicationChannel;
      page: number;
      limit: number;
    }
  ): Promise<IPaginatedLogs> {
    const filter: Record<string, unknown> = { userId };
    if (options.status) filter['status'] = options.status;
    if (options.channel) filter['channel'] = options.channel;

    const [documents, total] = await Promise.all([
      this._collection
        .find(filter)
        .sort({ createdAt: -1 })
        .skip((options.page - 1) * options.limit)
        .limit(options.limit)
        .toArray(),
      this._collection.countDocuments(filter),
    ]);

    return {
      logs: documents.map((doc) => new CommunicationLog(doc, doc._id)),
      total,
    };
  }

  public async findByStudentPaginated(
    studentId: string,
    options: {
      status?: CommunicationStatus;
      channel?: CommunicationChannel;
      page: number;
      limit: number;
    }
  ): Promise<IPaginatedLogs> {
    const filter: Record<string, unknown> = {
      relatedEntityType: 'student',
      relatedEntityId: studentId,
    };
    if (options.status) filter['status'] = options.status;
    if (options.channel) filter['channel'] = options.channel;

    const [documents, total] = await Promise.all([
      this._collection
        .find(filter)
        .sort({ createdAt: -1 })
        .skip((options.page - 1) * options.limit)
        .limit(options.limit)
        .toArray(),
      this._collection.countDocuments(filter),
    ]);

    return {
      logs: documents.map((doc) => new CommunicationLog(doc, doc._id)),
      total,
    };
  }

  /**
   * The caller's own rows about one child (see `ownMessagesFilter`), newest first. Other
   * adults' messages about the same child are not included.
   */
  public async findOwnAboutStudentPaginated(
    userId: string,
    studentId: string,
    options: {
      status?: CommunicationStatus;
      channel?: CommunicationChannel;
      page: number;
      limit: number;
    }
  ): Promise<IPaginatedLogs> {
    const and: Filter<LogDocument>[] = [ownMessagesFilter(userId), aboutStudentFilter(studentId)];
    if (options.status) and.push({ status: options.status });
    if (options.channel) and.push({ channel: options.channel });
    const filter: Filter<LogDocument> = { $and: and };

    const [documents, total] = await Promise.all([
      this._collection
        .find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip((options.page - 1) * options.limit)
        .limit(options.limit)
        .toArray(),
      this._collection.countDocuments(filter),
    ]);

    return {
      logs: documents.map((doc) => new CommunicationLog(doc, doc._id)),
      total,
    };
  }

  /** One row, only when it is the caller's own (see `ownMessagesFilter`). */
  public async findOwnById(id: string, userId: string): Promise<CommunicationLog | null> {
    if (!ObjectId.isValid(id) || !/^[a-f0-9]{24}$/i.test(id)) return null;
    const document = await this._collection.findOne({
      $and: [{ _id: new ObjectId(id) }, ownMessagesFilter(userId)],
    });
    if (!document || !document._id) return null;
    return new CommunicationLog(document, document._id);
  }

  /**
   * One page of the caller's own messages, newest first, from `cursor` on. The order is
   * `createdAt` then `_id`, so rows written in the same millisecond are neither repeated nor
   * skipped across pages.
   */
  public async findOwnPage(
    userId: string,
    query: IRecipientMessagesQuery
  ): Promise<IRecipientMessagesPage> {
    const and: Filter<LogDocument>[] = [ownMessagesFilter(userId)];
    if (query.studentId) and.push(aboutStudentFilter(query.studentId));
    // Messages only: not the phone calls and support tickets staff log.
    and.push({ channel: query.channel ?? { $in: [...MESSAGE_CHANNELS] } });
    if (query.kind) and.push({ kind: query.kind });
    const cursor = decodeCursor(query.cursor);
    if (cursor) {
      and.push({
        $or: [
          { createdAt: { $lt: cursor.createdAt } },
          { createdAt: cursor.createdAt, _id: { $lt: cursor.id } },
        ],
      });
    }
    const limit = Math.max(1, Math.floor(query.limit));
    const documents = await this._collection
      .find({ $and: and })
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit + 1)
      .toArray();
    const page = documents.slice(0, limit);
    const last = page[page.length - 1];
    return {
      logs: page.map((doc) => new CommunicationLog(doc, doc._id)),
      nextCursor: documents.length > limit && last ? encodeCursor(last) : null,
    };
  }

  public async findByUserId(userId: string): Promise<readonly CommunicationLog[]> {
    const documents = await this._collection.find({ userId }).sort({ createdAt: -1 }).toArray();

    return documents.map((doc) => new CommunicationLog(doc, doc._id));
  }

  /**
   * Update delivery status of a communication.
   *
   * @param id - Log ID
   * @param status - New status
   * @returns True if updated, false if not found
   */
  public async updateDeliveryStatus(id: string, status: CommunicationStatus): Promise<boolean> {
    const objectId = new ObjectId(id);
    const updateDoc: Record<string, unknown> = {
      status,
    };

    if (status === 'delivered') {
      updateDoc['deliveredAt'] = new Date();
    } else if (status === 'opened') {
      updateDoc['openedAt'] = new Date();
    } else if (status === 'clicked') {
      updateDoc['clickedAt'] = new Date();
    } else if (status === 'failed') {
      updateDoc['failedAt'] = new Date();
    }

    const result = await this._collection.updateOne({ _id: objectId }, { $set: updateDoc });

    return result.modifiedCount > 0;
  }

  /**
   * Update delivery status by external provider ID (e.g. Twilio MessageSid). A status that
   * would take the row back (`sent` after `delivered`) is ignored: see STATUS_MAY_FOLLOW.
   *
   * @param providerId - External provider message ID
   * @param status - New status
   * @param failureReason - Why it failed, as a code (`twilio_30003`); kept with a failure
   * @returns True if updated, false if not found or the status would go back
   */
  public async updateDeliveryStatusByProviderId(
    providerId: string,
    status: CommunicationStatus,
    failureReason?: string
  ): Promise<boolean> {
    const updateDoc: Record<string, unknown> = { status };

    if (status === 'delivered') {
      updateDoc['deliveredAt'] = new Date();
    } else if (status === 'failed' || status === 'bounced') {
      updateDoc['failedAt'] = new Date();
      if (failureReason) updateDoc['failureReason'] = failureReason;
    }

    const from = STATUS_MAY_FOLLOW[status];
    const filter: Filter<LogDocument> =
      from === undefined ? { providerId } : { providerId, status: { $in: [...from] } };
    const result = await this._collection.updateOne(filter, { $set: updateDoc });

    return result.modifiedCount > 0;
  }

  /**
   * Delete all communication logs for a user.
   *
   * @param userId - User ID
   * @returns Number of deleted logs
   */
  public async deleteByUserId(userId: string): Promise<number> {
    const result = await this._collection.deleteMany({ userId });
    return result.deletedCount;
  }

  /**
   * Delete every message sent to this account, whoever's row it was. With `deleteByUserId`
   * this removes everything kept about a person's messages when their account goes.
   */
  public async deleteByRecipientUserId(userId: string): Promise<number> {
    const result = await this._collection.deleteMany({ recipientUserId: userId });
    return result.deletedCount;
  }

  /**
   * Filter logs by communication channel.
   *
   * @param channel - Channel type
   * @returns Array of logs
   */
  public async filterByChannel(
    channel: CommunicationChannel
  ): Promise<readonly CommunicationLog[]> {
    const documents = await this._collection.find({ channel }).sort({ createdAt: -1 }).toArray();

    return documents.map((doc) => new CommunicationLog(doc, doc._id));
  }

  /**
   * Filter logs by communication type.
   *
   * @param type - Communication type
   * @returns Array of logs
   */
  public async filterByType(type: CommunicationType): Promise<readonly CommunicationLog[]> {
    const documents = await this._collection.find({ type }).sort({ createdAt: -1 }).toArray();

    return documents.map((doc) => new CommunicationLog(doc, doc._id));
  }
}
