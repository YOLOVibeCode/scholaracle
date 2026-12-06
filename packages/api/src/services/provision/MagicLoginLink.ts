import { createHash, randomBytes } from 'node:crypto';
import { ObjectId, type Db } from 'mongodb';
import { qrPngDataUrl } from '@scholaracle/auth';
import {
  NotFoundError,
  SENT_SIGN_IN_LINK_LIFETIME_HOURS,
  SIGN_IN_QR_LIFETIME_MINUTES,
} from '@scholaracle/contracts';
import {
  MagicLoginTokenRepository,
  StudentRepository,
  UserRepository,
  type IMagicLoginTokenStore,
  type MagicLoginConsumeResult,
} from '@scholaracle/database';

const MINUTE_MS = 60 * 1000;
/** A child's QR sign-in code (shown on screen, scanned on the spot). */
export const STUDENT_MAGIC_TTL_MS = SIGN_IN_QR_LIFETIME_MINUTES * MINUTE_MS;
/** A sign-in link sent by email or text, to a child or another adult. The message says the same. */
export const SENT_MAGIC_TTL_MS = SENT_SIGN_IN_LINK_LIFETIME_HOURS * 60 * MINUTE_MS;
/** A sharing invitation link lives 7 days (sharing-spec §4.7). */
export const INVITE_GROUP_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface IMagicLoginLinkIssued {
  readonly loginUrl: string;
  readonly expiresAt: Date;
  readonly qrDataUrl: string;
}

export type MagicConsumeResult = MagicLoginConsumeResult;

/** A one-time sign-in token for a parent, handed out by a short link (never stored raw). */
export interface IParentLinkToken {
  readonly token: string;
  readonly expiresAt: Date;
}

/**
 * How a child's sign-in link reaches them, which decides how long it lives and where it opens:
 * - `qr`: shown on the parent's screen and scanned on the spot by the child's iPad camera. Short
 *   (STUDENT_MAGIC_TTL_MS) and opens the web sign-in page directly (`/login?magic=`).
 * - `sent`: emailed or texted, often forwarded and opened later. SENT_MAGIC_TTL_MS, the lifetime
 *   the message states, and opens `/magic`, which hands it to the app on a phone.
 */
export type StudentLinkDelivery = 'qr' | 'sent';

export interface IMagicLoginLinkDeps {
  readonly database: Db;
  readonly baseUrl: string;
  readonly now?: () => Date;
  readonly studentTtlMs?: number;
  readonly sentTtlMs?: number;
  readonly inviteGroupTtlMs?: number;
  readonly qr?: (text: string) => Promise<string>;
  readonly tokens?: IMagicLoginTokenStore;
}

function hashToken(raw: string): string {
  return createHash('sha256').update(raw, 'utf8').digest('hex');
}

/**
 * Role-aware one-time magic login links.
 *
 * - issueForStudent: a child's QR code (15 min) or emailed/texted link (24 h)
 * - issueForContact: 24-h email/SMS link for accepted or pending-invite shared parents
 * - issueForParentLink: 24-h token for a parent who tapped a signing-in short link
 * - consume: returns userId (for bound accounts) or pendingInvite payload
 */
export class MagicLoginLink {
  private readonly _students: StudentRepository;
  private readonly _users: UserRepository;
  private readonly _tokens: IMagicLoginTokenStore;
  private readonly _baseUrl: string;
  private readonly _now: () => Date;
  private readonly _studentTtlMs: number;
  private readonly _sentTtlMs: number;
  private readonly _inviteGroupTtlMs: number;
  private readonly _qr: (text: string) => Promise<string>;

  constructor(deps: IMagicLoginLinkDeps) {
    this._students = new StudentRepository(deps.database);
    this._users = new UserRepository(deps.database);
    this._tokens = deps.tokens ?? new MagicLoginTokenRepository(deps.database);
    this._baseUrl = deps.baseUrl.replace(/\/$/, '');
    this._now = deps.now ?? ((): Date => new Date());
    this._studentTtlMs = deps.studentTtlMs ?? STUDENT_MAGIC_TTL_MS;
    this._sentTtlMs = deps.sentTtlMs ?? SENT_MAGIC_TTL_MS;
    this._inviteGroupTtlMs = deps.inviteGroupTtlMs ?? INVITE_GROUP_TTL_MS;
    this._qr = deps.qr ?? qrPngDataUrl;
  }

  /**
   * Issue a one-time sign-in link for a provisioned student account. A newer link replaces the
   * child's unused older one, whichever way either was delivered.
   */
  public async issueForStudent(
    studentId: string,
    delivery: StudentLinkDelivery
  ): Promise<IMagicLoginLinkIssued> {
    const student = await this._students.findById(studentId);
    const bound = student?.studentLogin;
    if (student === null || bound === undefined) {
      throw new NotFoundError('Student login not found');
    }
    const user = await this._users.findById(bound.userId);
    if (user === null || user.isSuspended || user.role !== 'student') {
      throw new NotFoundError('Student login not found');
    }

    await this._tokens.invalidateUnusedForUser('student', bound.userId);
    const isQr = delivery === 'qr';
    return this._mintToken(
      isQr ? this._studentTtlMs : this._sentTtlMs,
      async (tokenHash, expiresAt) => {
        await this._tokens.createForUser('student', bound.userId, tokenHash, expiresAt);
      },
      isQr ? 'webSignIn' : 'magicRouter'
    );
  }

  /**
   * Issue a long-lived (24 h) link for a shared-parent contact.
   *
   * @param studentId - The student the contact is linked to
   * @param userId    - The contact's user ID (null if invite is still pending)
   * @param inviteEmail - Required when userId is null (pending invite)
   */
  public async issueForContact(
    studentId: string,
    userId: string | null,
    inviteEmail: string | null
  ): Promise<IMagicLoginLinkIssued> {
    if (userId !== null) {
      // Links are per student: a fresh link for Christian must not kill the one for Ava.
      await this._tokens.invalidateUnusedForUser('sharedParent', userId, studentId);
      return this._mintToken(this._sentTtlMs, async (tokenHash, expiresAt) => {
        await this._tokens.createForUser('sharedParent', userId, tokenHash, expiresAt, studentId);
      });
    }

    if (inviteEmail === null) {
      throw new Error('inviteEmail is required for pending-invite contacts');
    }
    await this._tokens.invalidateUnusedForPendingInvite(studentId, inviteEmail);
    return this._mintToken(this._sentTtlMs, async (tokenHash, expiresAt) => {
      await this._tokens.createForPendingInvite(studentId, inviteEmail, tokenHash, expiresAt);
    });
  }

  /**
   * Issue the 7-day link of one sharing invitation: bound to the invited email and every student
   * in the group. Earlier unused links of the same group are dropped first (re-send semantics).
   */
  public async issueForInviteGroup(
    inviteEmail: string,
    studentIds: readonly string[],
    inviteGroupId: string
  ): Promise<IMagicLoginLinkIssued> {
    await this._tokens.invalidateUnusedForInviteGroup(inviteGroupId);
    return this._mintToken(this._inviteGroupTtlMs, async (tokenHash, expiresAt) => {
      await this._tokens.createForInviteGroup(
        inviteEmail,
        studentIds,
        tokenHash,
        expiresAt,
        inviteGroupId
      );
    });
  }

  /**
   * A one-time sign-in for a parent account (the owner or a shared adult), minted when they tap a
   * short link that signs them in (`parentLink`). Lives SENT_MAGIC_TTL_MS (24 h), works once, and
   * is stored hashed; the raw token is returned only to put in that one redirect. Consumed through
   * POST /api/auth/magic like every other link.
   *
   * Unlike the sent links, it does not replace the parent's other unused ones: each short link
   * mints its own, and two links opened together must both work.
   *
   * @throws NotFoundError when the account is missing, suspended or not a parent's.
   */
  public async issueForParentLink(userId: string): Promise<IParentLinkToken> {
    const user = ObjectId.isValid(userId) ? await this._users.findById(userId) : null;
    if (user === null || user.isSuspended || user.role !== 'parent') {
      throw new NotFoundError('Account not found');
    }
    const { raw, expiresAt } = await this._mintRaw(this._sentTtlMs, async (tokenHash, at) => {
      await this._tokens.createForUser('parentLink', userId, tokenHash, at);
    });
    return { token: raw, expiresAt };
  }

  /** Drop every unused invitation link (group or legacy per-student) for this email + student. */
  public async invalidateInviteTokens(inviteEmail: string, studentId: string): Promise<void> {
    await this._tokens.invalidateUnusedForInviteEmailAndStudent(inviteEmail, studentId);
  }

  /**
   * Drop the unused 24-h sign-in links an accepted shared adult holds for ONE student (removal /
   * leave). Links issued for other students stay valid; legacy links without a student go too.
   */
  public async invalidateContactLoginTokens(userId: string, studentId: string): Promise<void> {
    await this._tokens.invalidateUnusedForUser('sharedParent', userId, studentId);
  }

  public async consume(rawToken: string): Promise<MagicConsumeResult> {
    return this._tokens.consumeValid(hashToken(rawToken), this._now());
  }

  /** A fresh 32-byte token; only its SHA-256 hash is handed to `store`. */
  private async _mintRaw(
    ttlMs: number,
    store: (tokenHash: string, expiresAt: Date) => Promise<void>
  ): Promise<{ raw: string; expiresAt: Date }> {
    const raw = randomBytes(32).toString('base64url');
    const expiresAt = new Date(this._now().getTime() + ttlMs);
    await store(hashToken(raw), expiresAt);
    return { raw, expiresAt };
  }

  private async _mintToken(
    ttlMs: number,
    store: (tokenHash: string, expiresAt: Date) => Promise<void>,
    opens: 'magicRouter' | 'webSignIn' = 'magicRouter'
  ): Promise<IMagicLoginLinkIssued> {
    const { raw, expiresAt } = await this._mintRaw(ttlMs, store);
    // /magic routes mobile devices to the native app (or the install page); web browsers are
    // redirected to /login?magic= from that page. A QR code goes straight to /login?magic=, which
    // the web consumes through POST /api/auth/magic like every other link.
    const encoded = encodeURIComponent(raw);
    const loginUrl =
      opens === 'webSignIn'
        ? `${this._baseUrl}/login?magic=${encoded}`
        : `${this._baseUrl}/magic?token=${encoded}`;
    const qrDataUrl = await this._qr(loginUrl);
    return { loginUrl, expiresAt, qrDataUrl };
  }
}
