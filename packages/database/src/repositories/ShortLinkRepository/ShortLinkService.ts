import { MongoServerError, ObjectId, type Db } from 'mongodb';
import {
  SHORT_LINK_KINDS,
  SHORT_LINK_LIFETIME_DAYS,
  ValidationError,
  isShortLinkKind,
  isShortLinkTargetPath,
  type ShortLinkKind,
} from '@scholaracle/contracts';
import type { IShortLinkWriter } from './IShortLinkStore';
import { ShortLinkRepository } from './ShortLinkRepository';
import { generateShortLinkCode } from './shortLinkCode';

const DAY_MS = 24 * 60 * 60 * 1000;
const DUPLICATE_KEY = 11000;
/** A clash is about one in 10^17 per try; a few retries only guard against a broken generator. */
const MAX_CODE_ATTEMPTS = 5;

export interface ICreateShortLinkInput {
  /** The parent account (owner or shared adult) the message goes to. */
  readonly recipientUserId: string;
  /** A path on the web origin, e.g. `/dashboard/students/<id>?board=needs_attention`. */
  readonly targetPath: string;
  readonly kind: ShortLinkKind;
  /** Whether the first tap within 24 h signs the recipient in. */
  readonly signIn: boolean;
}

export interface ICreatedShortLink {
  readonly code: string;
  /** `${webOrigin}/s/${code}`: what goes in the message. */
  readonly url: string;
  readonly expiresAt: Date;
}

export interface IShortLinkServiceDeps {
  readonly database: Db;
  /** Where `/s/<code>` is served. Defaults to `shortLinkWebOrigin()`. */
  readonly webOrigin?: string;
  readonly now?: () => Date;
  readonly generateCode?: () => string;
  readonly store?: IShortLinkWriter;
}

/**
 * The site's web origin, from the same settings the text-message senders read
 * (`BASE_URL`, then `WEB_URL`, then `NEXT_PUBLIC_APP_URL`), without a trailing slash.
 */
export function shortLinkWebOrigin(env: NodeJS.ProcessEnv = process.env): string {
  const origin =
    env['BASE_URL'] || env['WEB_URL'] || env['NEXT_PUBLIC_APP_URL'] || 'https://scholarmancy.com';
  return origin.replace(/\/+$/, '');
}

function isDuplicateKey(error: unknown): boolean {
  return error instanceof MongoServerError && error.code === DUPLICATE_KEY;
}

function validate(input: ICreateShortLinkInput): void {
  if (typeof input.recipientUserId !== 'string' || !ObjectId.isValid(input.recipientUserId)) {
    throw new ValidationError('A short link needs the id of the account it is sent to.');
  }
  if (!isShortLinkTargetPath(input.targetPath)) {
    throw new ValidationError(
      'A short link can only open a page on this site (a path starting with one "/").'
    );
  }
  if (!isShortLinkKind(input.kind)) {
    throw new ValidationError(`A short link's kind is one of: ${SHORT_LINK_KINDS.join(', ')}.`);
  }
  if (typeof input.signIn !== 'boolean') {
    throw new ValidationError('A short link must say whether it signs its recipient in.');
  }
}

/**
 * Makes short personal links for messages. Usable from the API and the workers:
 *
 * ```ts
 * const links = new ShortLinkService({ database });
 * const { url } = await links.createShortLink({
 *   recipientUserId, targetPath: `/dashboard/students/${id}`, kind: 'text_summary', signIn: true,
 * });
 * ```
 *
 * The row stores the target path and the recipient, never a token; a tap is resolved by
 * `GET /api/short-links/:code/resolve`.
 */
export class ShortLinkService {
  private readonly _store: IShortLinkWriter;
  private readonly _webOrigin: string;
  private readonly _now: () => Date;
  private readonly _generateCode: () => string;

  constructor(deps: IShortLinkServiceDeps) {
    this._store = deps.store ?? new ShortLinkRepository(deps.database);
    this._webOrigin = (deps.webOrigin ?? shortLinkWebOrigin()).replace(/\/+$/, '');
    this._now = deps.now ?? ((): Date => new Date());
    this._generateCode = deps.generateCode ?? ((): string => generateShortLinkCode());
  }

  public async createShortLink(input: ICreateShortLinkInput): Promise<ICreatedShortLink> {
    validate(input);
    const createdAt = this._now();
    const expiresAt = new Date(createdAt.getTime() + SHORT_LINK_LIFETIME_DAYS * DAY_MS);
    for (let attempt = 1; ; attempt += 1) {
      const code = this._generateCode();
      try {
        await this._store.insert({
          code,
          targetPath: input.targetPath,
          recipientUserId: input.recipientUserId,
          kind: input.kind,
          signIn: input.signIn,
          createdAt,
          expiresAt,
        });
        return { code, url: `${this._webOrigin}/s/${code}`, expiresAt };
      } catch (error) {
        if (!isDuplicateKey(error) || attempt >= MAX_CODE_ATTEMPTS) {
          throw error;
        }
      }
    }
  }
}
