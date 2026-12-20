import type { ObjectId } from 'mongodb';
import type {
  IStudentAlertPreferences,
  ISourceIngestLastCounts,
  ITermSummarySettings,
} from '@scholaracle/contracts';

export interface IDataSourceCredentials {
  readonly encrypted: string;
  readonly iv: string;
}

export interface IDataSourceConfig {
  readonly institutionUrl?: string;
  readonly username?: string;
  readonly [key: string]: unknown;
}

export interface IDataSource {
  readonly id: string;
  readonly pluginId: string;
  readonly enabled: boolean;
  readonly credentials?: IDataSourceCredentials;
  readonly config?: IDataSourceConfig;
  /** Portal / institution base URL (may also appear under config.institutionUrl). */
  readonly baseUrl?: string;
  /** Institution external ID used in SLC ops (e.g. "exampleisd.instructure.com"). */
  readonly institutionExternalId?: string;
  readonly provider?: string;
  readonly schedule?: string;
  readonly dataTypes?: readonly string[];
  readonly lastScraped?: Date;
  readonly lastSuccess?: Date;
  /** Canonical successful ingest commit time (ISO-safe when serialized). */
  readonly lastSuccessAt?: Date;
  readonly lastRunId?: string;
  /** Adult who last committed a successful sync of this source for this child. */
  readonly lastSyncedByUserId?: string;
  readonly lastCounts?: ISourceIngestLastCounts;
  readonly lastError?: string | null;
  readonly status?: 'active' | 'error' | 'disabled';
  readonly stats?: {
    readonly totalScrapes?: number;
    readonly successRate?: number;
    readonly avgDuration?: number;
  };
}

export interface IStudentStats {
  readonly currentGPA?: number;
  readonly totalAssignments?: number;
  readonly missingAssignments?: number;
  readonly onTimeRate?: number;
  readonly lastUpdated?: Date;
}

/** Alert channels an adult may choose for a student. `push` goes to that person's own devices. */
export type SharedAlertChannel = 'email' | 'sms' | 'push';

/** A parent/guardian who has shared access to a student. */
export interface ISharedParent {
  /** The user ID of the shared parent. Null if invite is still pending. */
  readonly userId?: string;
  /** Email address the invite was sent to. */
  readonly email: string;
  /** Display name (populated once the user accepts). */
  readonly name?: string;
  /** Role of this shared parent. */
  readonly role: 'parent' | 'guardian' | 'caregiver';
  /** Whether this parent has admin rights (can invite/remove others, same as the primary owner). */
  readonly isAdmin?: boolean;
  /** Invite status. */
  readonly status: 'pending' | 'accepted' | 'declined';
  /** When the invite was sent. */
  readonly invitedAt: Date;
  /** When the invite was accepted (if accepted). */
  readonly acceptedAt?: Date;
  /** Phone number for SMS alerts. */
  readonly phone?: string;
  /** Whether to receive alerts (default true when accepted). */
  readonly receiveAlerts?: boolean;
  /** Channels for alert delivery. Set to ['email', 'push'] when the invitation is accepted. */
  readonly alertChannels?: readonly SharedAlertChannel[];
  /** Alert types to receive (undefined = all). */
  readonly alertTypes?: readonly string[];
  /**
   * Send this adult a copy of the student's Sunday weekly review by their alert channels
   * (student review spec §3.3, decision Q2). Off unless explicitly true.
   */
  readonly weeklyReviewCopy?: boolean;
  /** How this adult hears about this student (`AlertDelivery`). Unset: their account decides. */
  readonly delivery?: AlertDelivery;
  /**
   * This adult left text out for this student while their own account had texts on: the same
   * marker as the owner's (`IOwnerAlertPrefs.textsOff`). A channel list that merely lacks text
   * (the accept-time default is email + push) does not turn their texts off.
   */
  readonly textsOff?: boolean;
  /** Groups the entries one invitation created across several students (sharing-spec §4.3). */
  readonly inviteGroupId?: string;
  /** The owner or admin who sent the invitation. */
  readonly invitedByUserId?: string;
  /** Email transfer request. When populated, a transfer is pending for this account. */
  readonly transferRequest?: {
    readonly newEmail: string;
    readonly initiatedAt: Date;
    readonly expiresAt: Date;
    readonly oldEmailToken: string;
    readonly newEmailToken: string;
  };
}

/**
 * How one adult hears about one student's alerts.
 * - `now`: each message as it happens (one per child per sync for missing work), held only by
 *   that adult's quiet hours.
 * - `digest`: nothing at once; email waits for that adult's digest, texts for their daily text
 *   summary, and no separate push is sent.
 * Unset: the adult's account-wide settings decide, as before. A child asking for help always
 * goes at once, whatever is chosen here.
 */
export type AlertDelivery = 'now' | 'digest';

export const ALERT_DELIVERIES: readonly AlertDelivery[] = ['now', 'digest'];

/** Alias for shared parent / contact. */
export type IStudentContact = ISharedParent;

/** Resolved alert recipient for notification delivery. */
export interface IAlertRecipientResolved {
  readonly email: string;
  readonly phone?: string;
  readonly name?: string;
  /** Account id of this person; set for the owner and every accepted adult (push goes to its devices). */
  readonly userId?: string;
  readonly channels: readonly SharedAlertChannel[];
  readonly alertTypes?: readonly string[];
  /** As this person chose for this student; unset: their account decides. */
  readonly delivery?: AlertDelivery;
  readonly isPrimary: boolean;
}

/** Owner's per-student alert preferences. */
export interface IOwnerAlertPrefs {
  readonly receiveAlerts: boolean;
  readonly alertChannels: readonly SharedAlertChannel[];
  readonly alertTypes?: readonly string[];
  /** Copy of the student's weekly review to the owner (spec §3.3 Q2). Off unless true. */
  readonly weeklyReviewCopy?: boolean;
  /** How the owner hears about this student (`AlertDelivery`). Unset: their account decides. */
  readonly delivery?: AlertDelivery;
  /**
   * The owner left text out for this student while their account had texts on. That, or an
   * empty `alertChannels` (every channel off), is what turns the owner's texts off for one
   * student. A list that merely lacks text does not: one saved while the account had no
   * texts could not include it.
   */
  readonly textsOff?: boolean;
}

/** One person's alert preferences for a student (owner or accepted adult), as the resolver reads them. */
export interface IPersonAlertPrefs {
  readonly receiveAlerts: boolean;
  readonly alertChannels: readonly SharedAlertChannel[];
  readonly alertTypes?: readonly string[];
  /** Copy of the student's Sunday weekly review (student review §3.3 Q2). Off unless true. */
  readonly weeklyReviewCopy: boolean;
  /** How this person hears about this student; absent when they never chose. */
  readonly delivery?: AlertDelivery;
}

/** The owner's channels when they never set any (unchanged product default). */
export const DEFAULT_OWNER_ALERT_CHANNELS: readonly SharedAlertChannel[] = ['email'];

/** What the owner's own account says about the channels it decides for every student. */
export interface IOwnerAccountChannels {
  /** The account has texts on (`accountTextsOn`): a number, the opt-in and the text switch. */
  readonly texts: boolean;
}

/**
 * What an adult's own account says about their texts (`accountTexts`): whether texts are on,
 * and the account's number. Read for the owner and for every adult a student is shared with.
 */
export interface IAccountTexts extends IOwnerAccountChannels {
  /** The account's mobile number, when it has one. */
  readonly phone?: string;
}

function accountHasNumber(account: IAccountTexts): boolean {
  return typeof account.phone === 'string' && account.phone.trim() !== '';
}

/**
 * A shared adult's channels when the invitation chose none (sharing-spec §8 Q4). Written at
 * accept time and used as the read-time default, so storage, delivery and display agree.
 */
export const DEFAULT_SHARED_ALERT_CHANNELS: readonly SharedAlertChannel[] = ['email', 'push'];

/**
 * Whether the owner gets this student's alerts by text. Their own account decides: the
 * opt-in says "text me grade and assignment alerts", so an owner with texts on gets them for
 * every student, except one they turned every channel off for or left text out for while
 * texts were on.
 */
function ownerGetsTexts(
  prefs: IOwnerAlertPrefs | undefined,
  account: IOwnerAccountChannels
): boolean {
  return accountGetsTexts(prefs, account);
}

/** The per-student choices that can turn an account's texts off for one student. */
type TextsChoice = Pick<IOwnerAlertPrefs, 'textsOff'> & {
  readonly alertChannels?: readonly SharedAlertChannel[];
};

/**
 * The one rule for an adult whose texts follow their account (the owner, or an adult the
 * student is shared with): texts for this student while the account has them on, unless they
 * turned every channel off for it or left text out while texts were on (`textsOff`).
 */
function accountGetsTexts(prefs: TextsChoice | undefined, account: IOwnerAccountChannels): boolean {
  const silenced = prefs?.alertChannels !== undefined && prefs.alertChannels.length === 0;
  return account.texts && prefs?.textsOff !== true && !silenced;
}

/** The saved channels, with text put in or taken out as the person's account decides. */
function withOwnerTexts(
  saved: readonly SharedAlertChannel[],
  texts: boolean
): readonly SharedAlertChannel[] {
  if (!texts) return saved.filter((channel) => channel !== 'sms');
  return saved.includes('sms') ? saved : [...saved, 'sms'];
}

/**
 * The owner's effective alert preferences for a student: what delivery uses and what the
 * owner is shown.
 *
 * Email and push are the ones saved for the student (email when nothing was saved). Text is
 * not read from the saved list: it follows the owner's account (`ownerGetsTexts`).
 *
 * @param account - What the owner's account says. Left out, by a caller that asks about
 *   email, push or alert types only, the channels are the saved ones and say nothing
 *   reliable about texts.
 */
export function effectiveOwnerAlertPrefs(
  prefs: IOwnerAlertPrefs | undefined,
  account?: IOwnerAccountChannels
): IPersonAlertPrefs {
  const saved = prefs?.alertChannels ?? DEFAULT_OWNER_ALERT_CHANNELS;
  return {
    receiveAlerts: prefs?.receiveAlerts !== false,
    alertChannels:
      account === undefined ? saved : withOwnerTexts(saved, ownerGetsTexts(prefs, account)),
    ...(prefs?.alertTypes !== undefined ? { alertTypes: prefs.alertTypes } : {}),
    weeklyReviewCopy: prefs?.weeklyReviewCopy === true,
    ...(prefs?.delivery !== undefined ? { delivery: prefs.delivery } : {}),
  };
}

/**
 * Whether the owner has turned texts off for this student, once their channels are saved.
 *
 * Leaving text out says so only for an owner who was shown text as on. With texts off for the
 * account, or for a student they had silenced, the text switch is shown off whatever was
 * saved, so a list without text is not a choice against texts: what was said earlier stands.
 * Silence itself (no channel at all) is not one either, so texts come back with the alerts.
 *
 * @param before - The preferences saved so far, if any
 * @param chosen - The channels in this save; undefined when it says nothing about channels
 * @param account - What the owner's account says at the time of the save
 */
export function ownerTextsOffAfterSave(
  before: IOwnerAlertPrefs | undefined,
  chosen: readonly SharedAlertChannel[] | undefined,
  account: IOwnerAccountChannels
): boolean {
  return textsOffAfterSave(before, chosen, account);
}

/**
 * Whether an adult the student is shared with has turned texts off for this student, once
 * the channels on their row are saved: the owner's rule (`ownerTextsOffAfterSave`), read
 * against the adult's own account.
 *
 * @param before - Their row as saved so far
 * @param chosen - The channels in this save; undefined when it says nothing about channels
 * @param account - What the adult's own account says at the time of the save
 */
export function sharedTextsOffAfterSave(
  before: Pick<ISharedParent, 'alertChannels' | 'textsOff'>,
  chosen: readonly SharedAlertChannel[] | undefined,
  account: IOwnerAccountChannels
): boolean {
  return textsOffAfterSave(before, chosen, account);
}

function textsOffAfterSave(
  before: TextsChoice | undefined,
  chosen: readonly SharedAlertChannel[] | undefined,
  account: IOwnerAccountChannels
): boolean {
  const saidBefore = before?.textsOff === true;
  // Nothing said about channels, or every channel turned off ("Silence"): neither is about text.
  if (chosen === undefined || chosen.length === 0) return saidBefore;
  if (chosen.includes('sms')) return false;
  // Text left out. That turns it off only for someone who had it. One whose account has texts
  // off, or who comes back from silence, was not shown text as on.
  return accountGetsTexts(before, account) ? true : saidBefore;
}

/**
 * A shared adult's effective alert preferences for a student (pending or accepted row): what
 * delivery uses and what they are shown.
 *
 * Email and push are the ones on the row. Text follows the adult's own account, as the
 * owner's does: with texts on there, text is on for every student they follow except one
 * they turned it off for (`textsOff`) or silenced. With texts off on an account that has a
 * number, there is no text. An account with no number leaves text to the row, so an adult
 * who opted in from the inviter's link (on the row's number) still gets texts.
 *
 * @param account - What the adult's own account says. Left out, by a caller that asks about
 *   email, push or alert types only, the channels are the ones on the row.
 */
export function effectiveSharedAlertPrefs(
  row: Pick<
    ISharedParent,
    'receiveAlerts' | 'alertChannels' | 'alertTypes' | 'weeklyReviewCopy' | 'delivery' | 'textsOff'
  >,
  account?: IAccountTexts
): IPersonAlertPrefs {
  const saved = row.alertChannels ?? DEFAULT_SHARED_ALERT_CHANNELS;
  let alertChannels = saved;
  if (account?.texts === true) {
    alertChannels = withOwnerTexts(saved, accountGetsTexts(row, account));
  } else if (account !== undefined && accountHasNumber(account)) {
    alertChannels = withOwnerTexts(saved, false);
  }
  return {
    receiveAlerts: row.receiveAlerts !== false,
    alertChannels,
    ...(row.alertTypes !== undefined ? { alertTypes: row.alertTypes } : {}),
    weeklyReviewCopy: row.weeklyReviewCopy === true,
    ...(row.delivery !== undefined ? { delivery: row.delivery } : {}),
  };
}

/**
 * The number a shared adult's texts for this student go to, before consent is checked: their
 * account's number when the account has texts on; none when the account has a number with
 * texts off; the row's number when the account has none (an opt-in from the inviter's link).
 * Unknown account: the row's number, as before accounts were read.
 */
export function sharedTextNumber(
  row: Pick<ISharedParent, 'phone'>,
  account: IAccountTexts | undefined
): string | undefined {
  if (account === undefined) return row.phone;
  if (account.texts) return accountHasNumber(account) ? account.phone : undefined;
  if (accountHasNumber(account)) return undefined;
  return row.phone;
}

/** Parent-provisioned student login bound to this profile. */
export interface IStudentLogin {
  readonly userId: string;
  /** Parent flag. Omitted / undefined is treated as false by the Student constructor. */
  readonly showGrades?: boolean;
  readonly createdAt: Date;
  /** Profile owner who created or last rebound this login. */
  readonly provisionedByUserId?: string;
}

export interface IStudentData {
  readonly userId: ObjectId | string;
  readonly name: string;
  readonly grade?: number;
  readonly studentId?: string;
  readonly dataSources?: readonly IDataSource[];
  readonly stats?: IStudentStats;
  readonly alertPreferences?: IStudentAlertPreferences;
  /** Additional parents/guardians who have access to this student. */
  readonly sharedWith?: readonly ISharedParent[];
  /** Owner's per-student alert preferences (opt-out, channels). */
  readonly ownerAlertPrefs?: IOwnerAlertPrefs;
  /** End-of-term summaries for this child (on unless `enabled` is false). */
  readonly termSummary?: ITermSummarySettings;
  /** Optional email where the student receives alert notifications (same content as parents). */
  readonly alertEmail?: string;
  /** Student-facing login for this profile. Absent until a parent provisions one. */
  readonly studentLogin?: IStudentLogin;
  readonly createdAt?: Date;
  readonly updatedAt?: Date;
}

/**
 * Student model representing a student profile.
 */
export class Student {
  public readonly _id?: ObjectId;
  public readonly userId: ObjectId | string;
  public readonly name: string;
  public readonly grade?: number;
  public readonly studentId?: string;
  public readonly dataSources: readonly IDataSource[];
  public readonly stats?: IStudentStats;
  public readonly alertPreferences?: IStudentAlertPreferences;
  public readonly sharedWith: readonly ISharedParent[];
  public readonly ownerAlertPrefs?: IOwnerAlertPrefs;
  public readonly termSummary?: ITermSummarySettings;
  /** Email where the student receives alert notifications (same content as parents). */
  public readonly alertEmail?: string;
  public readonly studentLogin?: IStudentLogin;
  public readonly createdAt: Date;
  public readonly updatedAt: Date;

  constructor(data: IStudentData, id?: ObjectId) {
    this._id = id;
    this.userId = data.userId;
    this.name = data.name;
    this.grade = data.grade;
    this.studentId = data.studentId;
    this.dataSources = data.dataSources ?? [];
    this.stats = data.stats;
    this.alertPreferences = data.alertPreferences;
    this.sharedWith = data.sharedWith ?? [];
    this.ownerAlertPrefs = data.ownerAlertPrefs;
    this.termSummary = data.termSummary;
    this.alertEmail = data.alertEmail;
    this.studentLogin = data.studentLogin
      ? {
          userId: data.studentLogin.userId,
          showGrades: data.studentLogin.showGrades === true,
          createdAt: data.studentLogin.createdAt,
          ...(data.studentLogin.provisionedByUserId !== undefined &&
          data.studentLogin.provisionedByUserId !== ''
            ? { provisionedByUserId: data.studentLogin.provisionedByUserId }
            : {}),
        }
      : undefined;
    this.createdAt = data.createdAt ?? new Date();
    this.updatedAt = data.updatedAt ?? new Date();
  }

  /** Whether a contact with this email exists in sharedWith. */
  public hasContact(email: string): boolean {
    const lower = email.trim().toLowerCase();
    return this.sharedWith.some((sp) => sp.email.trim().toLowerCase() === lower);
  }

  /**
   * Get all alert recipients: owner (if opted in) + accepted contacts with receiveAlerts.
   *
   * @param ownerAccount - What the owner's account says about channels they did not choose
   *   for this student (see `effectiveOwnerAlertPrefs`)
   * @param sharedAccounts - What each accepted adult's own account says, by user id (see
   *   `effectiveSharedAlertPrefs` and `sharedTextNumber`). An adult missing from it is read
   *   from their row alone.
   */
  public getAllAlertRecipients(
    ownerEmail: string,
    ownerPhone?: string,
    ownerAccount?: IOwnerAccountChannels,
    sharedAccounts?: ReadonlyMap<string, IAccountTexts>
  ): readonly IAlertRecipientResolved[] {
    const out: IAlertRecipientResolved[] = [];
    const ownerPrefs = effectiveOwnerAlertPrefs(this.ownerAlertPrefs, ownerAccount);
    if (ownerPrefs.receiveAlerts) {
      out.push({
        email: ownerEmail,
        phone: ownerPhone,
        userId: this.userId.toString(),
        channels: ownerPrefs.alertChannels,
        alertTypes: ownerPrefs.alertTypes,
        ...(ownerPrefs.delivery !== undefined ? { delivery: ownerPrefs.delivery } : {}),
        isPrimary: true,
      });
    }
    for (const sp of this.sharedWith) {
      if (sp.status !== 'accepted') continue;
      const account = sp.userId !== undefined ? sharedAccounts?.get(sp.userId) : undefined;
      const prefs = effectiveSharedAlertPrefs(sp, account);
      if (!prefs.receiveAlerts) continue;
      out.push({
        email: sp.email,
        phone: sharedTextNumber(sp, account),
        name: sp.name,
        ...(sp.userId ? { userId: sp.userId } : {}),
        channels: prefs.alertChannels,
        alertTypes: prefs.alertTypes,
        ...(prefs.delivery !== undefined ? { delivery: prefs.delivery } : {}),
        isPrimary: false,
      });
    }
    if (this.alertEmail?.trim()) {
      out.push({
        email: this.alertEmail.trim(),
        channels: ['email'],
        isPrimary: false,
      });
    }
    return out;
  }

  /** Get all parent user IDs (primary owner + accepted shared parents). */
  public getAllParentUserIds(): readonly string[] {
    const ids: string[] = [this.userId.toString()];
    for (const sp of this.sharedWith) {
      if (sp.status === 'accepted' && sp.userId) {
        ids.push(sp.userId);
      }
    }
    return ids;
  }

  /** Check if a given user ID has access to this student (owner or shared). */
  public hasAccess(userId: string): boolean {
    if (this.userId.toString() === userId) return true;
    return this.sharedWith.some((sp) => sp.status === 'accepted' && sp.userId === userId);
  }

  /** Check if a given user ID is the primary owner. */
  public isOwner(userId: string): boolean {
    return this.userId.toString() === userId;
  }

  /**
   * The userId to use as the tenant key for slc_* reads and writes.
   * Always returns the primary owner's userId, regardless of who triggered the operation.
   * Use this after a successful `hasAccess` check instead of the requesting user's id.
   */
  public dataUserId(): string {
    return this.userId.toString();
  }

  /** Check if a given user ID can administer this student (owner or admin-promoted shared parent). */
  public canAdmin(userId: string): boolean {
    if (this.isOwner(userId)) return true;
    return this.sharedWith.some(
      (sp) => sp.status === 'accepted' && sp.userId === userId && sp.isAdmin === true
    );
  }

  /** The caller's level of access, or null when they have none (sharing-spec §4.1). */
  public accessFor(userId: string): 'owner' | 'admin' | 'member' | null {
    if (this.isOwner(userId)) return 'owner';
    const row = this.sharedWith.find((sp) => sp.status === 'accepted' && sp.userId === userId);
    if (!row) return null;
    return row.isAdmin === true ? 'admin' : 'member';
  }

  /** Adults who can see this student: the owner plus every accepted shared adult. */
  public peopleCount(): number {
    return 1 + this.sharedWith.filter((sp) => sp.status === 'accepted').length;
  }

  /**
   * The caller's own alert preferences for this student, or null when they have no access
   * (sharing-spec §4.5). Owner: `ownerAlertPrefs`; accepted adult: their `sharedWith` row.
   * `receiveAlerts: false` or no channels means the person has silenced this student.
   *
   * @param account - What this person's own account says: whether text is among the
   *   channels follows it, for the owner and for an adult the student is shared with alike.
   */
  public alertPrefsFor(userId: string, account?: IAccountTexts): IPersonAlertPrefs | null {
    if (this.isOwner(userId)) return effectiveOwnerAlertPrefs(this.ownerAlertPrefs, account);
    const row = this.sharedWith.find((sp) => sp.status === 'accepted' && sp.userId === userId);
    return row ? effectiveSharedAlertPrefs(row, account) : null;
  }
}
