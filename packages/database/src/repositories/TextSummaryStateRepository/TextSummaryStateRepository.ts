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
  /** The day a sender has taken to text this person: set before the text goes, so only one does. */
  readonly claimedSlot?: string;
  readonly claimedAt?: Date;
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
  /**
   * Takes this person's day before their summary is sent. True for exactly one caller; false when
   * the day is already dealt with or another caller (a second worker during a deploy, say) has it.
   */
  claimSlot(userId: string, slot: string, now: Date): Promise<boolean>;
  /** Gives the day back after a send that failed and will be tried again. */
  releaseSlot(userId: string, slot: string): Promise<void>;
}

/** Mongo's error code for "a row with this key is already there". */
const DUPLICATE_KEY = 11000;

export interface ITextSummaryStateRepository
  extends ITextSummaryStateReader, ITextSummaryStateWriter {}

export const TEXT_SUMMARY_STATE_COLLECTION = 'text_summary_state';

function stateOf(doc: ITextSummaryState): ITextSummaryState {
  return {
    userId: doc.userId,
    ...(typeof doc.lastSlot === 'string' ? { lastSlot: doc.lastSlot } : {}),
    ...(doc.lastTextSummaryAt instanceof Date ? { lastTextSummaryAt: doc.lastTextSummaryAt } : {}),
    ...(typeof doc.claimedSlot === 'string' ? { claimedSlot: doc.claimedSlot } : {}),
    ...(doc.claimedAt instanceof Date ? { claimedAt: doc.claimedAt } : {}),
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

  public async claimSlot(userId: string, slot: string, now: Date): Promise<boolean> {
    try {
      // One row per person (unique userId). Matching takes the day; a row already claimed or
      // dealt with for this day does not match, and the upsert then hits the unique key:
      // someone else has it.
      const result = await this._collection.updateOne(
        { userId, lastSlot: { $ne: slot }, claimedSlot: { $ne: slot } },
        { $set: { claimedSlot: slot, claimedAt: now, updatedAt: now } },
        { upsert: true }
      );
      return result.modifiedCount === 1 || result.upsertedCount === 1;
    } catch (error: unknown) {
      if ((error as { code?: unknown }).code === DUPLICATE_KEY) return false;
      throw error;
    }
  }

  public async releaseSlot(userId: string, slot: string): Promise<void> {
    await this._collection.updateOne(
      { userId, claimedSlot: slot },
      { $unset: { claimedSlot: '', claimedAt: '' }, $set: { updatedAt: new Date() } }
    );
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
