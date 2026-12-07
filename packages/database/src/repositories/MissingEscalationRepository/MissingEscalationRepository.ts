import { ObjectId, type Collection, type Db } from 'mongodb';

export const MISSING_ESCALATION_EVENTS_COLLECTION = 'missing_escalation_events';
export const MISSING_ESCALATION_CLAIMS_COLLECTION = 'missing_escalation_claims';

/** Mongo's error code for "a row with this key is already there". */
const DUPLICATE_KEY = 11000;

/** One newly missing item of an escalation event. */
export interface IMissingEscalationItem {
  readonly externalId?: string;
  readonly title: string;
  readonly dueAt?: string;
}

/**
 * One react that found many newly missing items for a child (rule 1). Kept until the workers
 * have texted (or decided not to text) every adult who gets that child's texts, or it is too
 * old to still be news.
 */
export interface IMissingEscalationEvent {
  readonly id: string;
  /** The child's Mongo id. */
  readonly studentId: string;
  /** How many items were newly missing in that react. */
  readonly newCount: number;
  readonly items: readonly IMissingEscalationItem[];
  readonly createdAt: Date;
  /** People who have been dealt with for this event (texted, or not to be texted for it). */
  readonly handledBy: readonly string[];
}

interface IEventRow {
  _id?: ObjectId;
  studentId: string;
  newCount: number;
  items: IMissingEscalationItem[];
  createdAt: Date;
  handledBy: string[];
  expiresAt: Date;
}

interface IClaimRow {
  userId: string;
  studentId: string;
  /** The person's calendar day, `YYYY-MM-DD`. */
  day: string;
  claimedAt: Date;
  expiresAt: Date;
}

const KEEP_MS = 3 * 24 * 60 * 60 * 1000;

/**
 * What the escalation rule keeps: its events (rule 1) and the one-text-per-person-per-child-
 * per-day claims. The claim is a row under a unique key, so only one caller can take a day.
 */
export class MissingEscalationRepository {
  private readonly _events: Collection<IEventRow>;
  private readonly _claims: Collection<IClaimRow>;

  constructor(database: Db) {
    this._events = database.collection<IEventRow>(MISSING_ESCALATION_EVENTS_COLLECTION);
    this._claims = database.collection<IClaimRow>(MISSING_ESCALATION_CLAIMS_COLLECTION);
  }

  public async recordEvent(input: {
    readonly studentId: string;
    readonly newCount: number;
    readonly items: readonly IMissingEscalationItem[];
    readonly at: Date;
  }): Promise<void> {
    await this._events.insertOne({
      studentId: input.studentId,
      newCount: input.newCount,
      items: [...input.items],
      createdAt: input.at,
      handledBy: [],
      expiresAt: new Date(input.at.getTime() + KEEP_MS),
    });
  }

  /** Events from `since` on, oldest first. */
  public async findSince(since: Date): Promise<IMissingEscalationEvent[]> {
    const rows = await this._events
      .find({ createdAt: { $gte: since } })
      .sort({ createdAt: 1 })
      .toArray();
    return rows.map((row) => ({
      id: (row._id ?? new ObjectId()).toHexString(),
      studentId: row.studentId,
      newCount: row.newCount,
      items: row.items,
      createdAt: row.createdAt,
      handledBy: row.handledBy,
    }));
  }

  public async markHandled(eventId: string, userId: string): Promise<void> {
    if (!ObjectId.isValid(eventId)) return;
    await this._events.updateOne(
      { _id: new ObjectId(eventId) },
      { $addToSet: { handledBy: userId } }
    );
  }

  /** True for exactly one caller per person, child and day; false when it is taken. */
  public async claimDay(
    userId: string,
    studentId: string,
    day: string,
    now: Date
  ): Promise<boolean> {
    try {
      await this._claims.insertOne({
        userId,
        studentId,
        day,
        claimedAt: now,
        expiresAt: new Date(now.getTime() + KEEP_MS),
      });
      return true;
    } catch (error: unknown) {
      if ((error as { code?: unknown }).code === DUPLICATE_KEY) return false;
      throw error;
    }
  }

  /** Gives the day back after a send that did not go out and will be tried again. */
  public async releaseDay(userId: string, studentId: string, day: string): Promise<void> {
    await this._claims.deleteOne({ userId, studentId, day });
  }

  public async isDayClaimed(userId: string, studentId: string, day: string): Promise<boolean> {
    return (await this._claims.countDocuments({ userId, studentId, day }, { limit: 1 })) > 0;
  }
}
