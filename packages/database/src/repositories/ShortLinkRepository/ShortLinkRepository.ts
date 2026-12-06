import { ObjectId, type Collection, type Db } from 'mongodb';
import { SHORT_LINK_SIGN_IN_WINDOW_HOURS, type ShortLinkKind } from '@scholaracle/contracts';
import type { INewShortLink, IShortLink, IShortLinkRepository } from './IShortLinkStore';

export const SHORT_LINKS_COLLECTION = 'short_links';

const HOUR_MS = 60 * 60 * 1000;

interface IShortLinkDocument {
  _id?: ObjectId;
  code: string;
  targetPath: string;
  recipientUserId: ObjectId;
  kind: ShortLinkKind;
  signIn: boolean;
  signInUsedAt?: Date;
  createdAt: Date;
  expiresAt: Date;
  clicks: number;
  lastClickedAt?: Date;
}

function toShortLink(doc: IShortLinkDocument): IShortLink {
  return {
    code: doc.code,
    targetPath: doc.targetPath,
    recipientUserId: doc.recipientUserId.toString(),
    kind: doc.kind,
    signIn: doc.signIn,
    ...(doc.signInUsedAt ? { signInUsedAt: doc.signInUsedAt } : {}),
    createdAt: doc.createdAt,
    expiresAt: doc.expiresAt,
    clicks: doc.clicks,
    ...(doc.lastClickedAt ? { lastClickedAt: doc.lastClickedAt } : {}),
  };
}

/**
 * Short personal links (`/s/<code>`), one row per link. Rows hold no sign-in token, raw or
 * hashed: the one-time token is minted when the link is tapped and kept (hashed) with the other
 * magic sign-in tokens. The database removes a row when it expires (TTL index on `expiresAt`).
 */
export class ShortLinkRepository implements IShortLinkRepository {
  private readonly _collection: Collection<IShortLinkDocument>;

  constructor(database: Db) {
    this._collection = database.collection<IShortLinkDocument>(SHORT_LINKS_COLLECTION);
  }

  /** The same indexes `createIndexes` makes; for tests and tools that run without it. */
  public async ensureIndexes(): Promise<void> {
    await this._collection.createIndex({ code: 1 }, { unique: true });
    await this._collection.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
    await this._collection.createIndex({ recipientUserId: 1 });
  }

  public async insert(link: INewShortLink): Promise<IShortLink> {
    const doc: IShortLinkDocument = {
      code: link.code,
      targetPath: link.targetPath,
      recipientUserId: new ObjectId(link.recipientUserId),
      kind: link.kind,
      signIn: link.signIn,
      createdAt: link.createdAt,
      expiresAt: link.expiresAt,
      clicks: 0,
    };
    await this._collection.insertOne(doc);
    return toShortLink(doc);
  }

  public async findActiveByCode(code: string, now: Date = new Date()): Promise<IShortLink | null> {
    const doc = await this._collection.findOne({ code, expiresAt: { $gt: now } });
    return doc ? toShortLink(doc) : null;
  }

  public async recordClick(code: string, now: Date = new Date()): Promise<IShortLink | null> {
    const doc = await this._collection.findOneAndUpdate(
      { code, expiresAt: { $gt: now } },
      { $inc: { clicks: 1 }, $set: { lastClickedAt: now } },
      { returnDocument: 'after' }
    );
    return doc ? toShortLink(doc) : null;
  }

  public async claimSignIn(code: string, now: Date = new Date()): Promise<boolean> {
    const madeAfter = new Date(now.getTime() - SHORT_LINK_SIGN_IN_WINDOW_HOURS * HOUR_MS);
    const result = await this._collection.updateOne(
      {
        code,
        signIn: true,
        signInUsedAt: { $exists: false },
        createdAt: { $gt: madeAfter },
        expiresAt: { $gt: now },
      },
      { $set: { signInUsedAt: now } }
    );
    return result.modifiedCount === 1;
  }
}
