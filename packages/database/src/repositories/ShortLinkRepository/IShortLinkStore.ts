import type { ShortLinkKind } from '@scholaracle/contracts';

/**
 * One short personal link (`/s/<code>`). It never holds a sign-in token: a one-time token is
 * minted for the recipient when the link is tapped, and only its hash is stored, elsewhere.
 */
export interface IShortLink {
  readonly code: string;
  /** A path on the web origin (`isShortLinkTargetPath`), never a full URL. */
  readonly targetPath: string;
  /** The parent account (owner or shared adult) the link was sent to. */
  readonly recipientUserId: string;
  readonly kind: ShortLinkKind;
  /** Whether the first tap within the sign-in window signs the recipient in. */
  readonly signIn: boolean;
  /** When the one sign-in was handed out. Unset until then; never cleared. */
  readonly signInUsedAt?: Date;
  readonly createdAt: Date;
  /** createdAt + SHORT_LINK_LIFETIME_DAYS. The database removes the link at this time. */
  readonly expiresAt: Date;
  readonly clicks: number;
  readonly lastClickedAt?: Date;
}

export interface INewShortLink {
  readonly code: string;
  readonly targetPath: string;
  readonly recipientUserId: string;
  readonly kind: ShortLinkKind;
  readonly signIn: boolean;
  readonly createdAt: Date;
  readonly expiresAt: Date;
}

export interface IShortLinkReader {
  /** The link, while it is within its lifetime; null for an unknown or expired code. */
  findActiveByCode(code: string, now?: Date): Promise<IShortLink | null>;
}

export interface IShortLinkWriter {
  /** Rejects with a duplicate-key error (11000) when the code is taken. */
  insert(link: INewShortLink): Promise<IShortLink>;
  /**
   * Counts a tap on a link within its lifetime and returns it as it is now; null for an unknown
   * or expired code (nothing is counted then).
   */
  recordClick(code: string, now?: Date): Promise<IShortLink | null>;
  /**
   * Takes the link's one sign-in: true for exactly one caller, and only while the link was made
   * with `signIn`, has not handed it out yet, and is less than SHORT_LINK_SIGN_IN_WINDOW_HOURS
   * old. Sets `signInUsedAt`.
   */
  claimSignIn(code: string, now?: Date): Promise<boolean>;
}

export interface IShortLinkRepository extends IShortLinkReader, IShortLinkWriter {}
