import type { Db } from 'mongodb';
import {
  SHORT_LINK_SIGN_IN_WINDOW_HOURS,
  isShortLinkCode,
  isShortLinkTargetPath,
  type IShortLinkResolveResponse,
} from '@scholaracle/contracts';
import {
  ShortLinkRepository,
  UserRepository,
  type IShortLink,
  type IShortLinkWriter,
} from '@scholaracle/database';
import { MagicLoginLink } from '../provision/MagicLoginLink';

const HOUR_MS = 60 * 60 * 1000;

export interface IShortLinkResolverDeps {
  readonly database: Db;
  /** Web origin for the magic-link issuer; the resolver itself only returns paths. */
  readonly baseUrl: string;
  readonly now?: () => Date;
  readonly links?: Pick<IShortLinkWriter, 'recordClick' | 'claimSignIn'>;
  readonly signIn?: Pick<MagicLoginLink, 'issueForParentLink'>;
}

/**
 * Where a tap on `/s/<code>` goes (GET /api/short-links/:code/resolve).
 *
 * - Unknown, malformed or expired (30 days) code: null, which the route answers with 404.
 * - First tap of a `signIn` link within 24 h of its making, recipient still an active parent:
 *   a fresh one-time `parentLink` token for that recipient, and the link's sign-in is spent.
 *   The visitor goes to `/login?magic=…&redirect=<target>`, the web sign-in, which consumes it
 *   through POST /api/auth/magic and opens the target. Not `/magic`: the phone app claims that
 *   path (iOS universal link, Android app link), would spend the token, and cannot open the page.
 * - Anything else (sign-in spent or past its window, a link without sign-in, a suspended or
 *   deleted recipient): the target itself; the web asks a signed-out visitor to sign in first
 *   and then returns them there.
 *
 * The token is minted per tap and only for the link's own recipient; the link row never holds it.
 */
export class ShortLinkResolver {
  private readonly _links: Pick<IShortLinkWriter, 'recordClick' | 'claimSignIn'>;
  private readonly _users: UserRepository;
  private readonly _signIn: Pick<MagicLoginLink, 'issueForParentLink'>;
  private readonly _now: () => Date;

  constructor(deps: IShortLinkResolverDeps) {
    this._links = deps.links ?? new ShortLinkRepository(deps.database);
    this._users = new UserRepository(deps.database);
    this._now = deps.now ?? ((): Date => new Date());
    this._signIn =
      deps.signIn ??
      new MagicLoginLink({ database: deps.database, baseUrl: deps.baseUrl, now: this._now });
  }

  public async resolve(code: string): Promise<IShortLinkResolveResponse | null> {
    if (!isShortLinkCode(code)) {
      return null;
    }
    const now = this._now();
    const link = await this._links.recordClick(code, now);
    if (link === null || !isShortLinkTargetPath(link.targetPath)) {
      return null;
    }
    if (this._mayStillSignIn(link, now) && (await this._recipientCanSignIn(link))) {
      // Atomic: of two taps at the same moment, only one gets the sign-in.
      if (await this._links.claimSignIn(code, now)) {
        const { token } = await this._signIn.issueForParentLink(link.recipientUserId);
        return {
          redirect: `/login?magic=${encodeURIComponent(token)}&redirect=${encodeURIComponent(link.targetPath)}`,
        };
      }
    }
    return { redirect: link.targetPath };
  }

  private _mayStillSignIn(link: IShortLink, now: Date): boolean {
    return (
      link.signIn &&
      link.signInUsedAt === undefined &&
      now.getTime() - link.createdAt.getTime() < SHORT_LINK_SIGN_IN_WINDOW_HOURS * HOUR_MS
    );
  }

  private async _recipientCanSignIn(link: IShortLink): Promise<boolean> {
    const user = await this._users.findById(link.recipientUserId);
    return user !== null && !user.isSuspended && user.role === 'parent';
  }
}
