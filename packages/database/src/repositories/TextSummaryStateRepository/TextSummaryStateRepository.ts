import type { Collection, Db, ObjectId } from 'mongodb';

/** Where one person's daily text summary stands. One row per person (`userId`). */
export interface ITextSummaryState {
  readonly userId: string;
  /**
   * The school day (`YYYY-MM-DD`, the person's own calendar) whose summary was dealt with:
   * sent, refused for good, or not needed because nothing was missing. Nothing more is tried
   * for that day, also after a restart.
   */
  readonly lastSlot?: string;
  /** When the last summary went out: "new" in the next one counts from here. */
  readonly lastTextSummaryAt?: Date;
  readonly updatedAt: Date;
}

export interface ITextSummaryStateReader {
  findByUserId(userId: string): Promise<ITextSummaryState | null>;
  /** The rows of these people, by user id; people with none are not in the map. */
  findByUserIds(userIds: readonly string[]): Promise<Map<string, ITextSummaryState>>;
}

export interface ITextSummaryStateWriter {
  /** The day's summary is dealt with; with `sentAt`, it went out then. */
  markSlot(userId: string, slot: string, sentAt?: Date): Promise<void>;
}

export interface ITextSummaryStateRepository
  extends ITextSummaryStateReader, ITextSummaryStateWriter {}

export const TEXT_SUMMARY_STATE_COLLECTION = 'text_summary_state';

function stateOf(doc: ITextSummaryState): ITextSummaryState {
  return {
    userId: doc.userId,
    ...(typeof doc.lastSlot === 'string' ? { lastSlot: doc.lastSlot } : {}),
    ...(doc.lastTextSummaryAt instanceof Date ? { lastTextSummaryAt: doc.lastTextSummaryAt } : {}),
    updatedAt: doc.updatedAt,
  };
}

/** The daily text summary's record of what was done for each person (see ITextSummaryState). */
export class TextSummaryStateRepository implements ITextSummaryStateRepository {
  private readonly _collection: Collection<ITextSummaryState & { _id?: ObjectId }>;

  constructor(database: Db) {
    this._collection = database.collection<ITextSummaryState & { _id?: ObjectId }>(
      TEXT_SUMMARY_STATE_COLLECTION
    );
  }

  public async findByUserId(userId: string): Promise<ITextSummaryState | null> {
    const doc = await this._collection.findOne({ userId });
    return doc ? stateOf(doc) : null;
  }

  public async findByUserIds(userIds: readonly string[]): Promise<Map<string, ITextSummaryState>> {
    const out = new Map<string, ITextSummaryState>();
    if (userIds.length === 0) return out;
    const docs = await this._collection.find({ userId: { $in: [...userIds] } }).toArray();
    for (const doc of docs) out.set(doc.userId, stateOf(doc));
    return out;
  }

  public async markSlot(userId: string, slot: string, sentAt?: Date): Promise<void> {
    const now = new Date();
    await this._collection.updateOne(
      { userId },
      {
        $set: {
          lastSlot: slot,
          updatedAt: now,
          ...(sentAt !== undefined ? { lastTextSummaryAt: sentAt } : {}),
        },
      },
      { upsert: true }
    );
  }
}
