import type { ObjectId } from 'mongodb';

/** Single digest time slot: time (HH:mm), label, and whether it is enabled. */
export interface IDigestSlot {
  readonly time: string;
  readonly label: string;
  readonly enabled: boolean;
}

export interface IUserPreferences {
  readonly notifications: {
    readonly push: boolean;
    readonly email: boolean;
    readonly sms: boolean;
    readonly quietHours?: {
      readonly enabled: boolean;
      readonly start: string;
      readonly end: string;
      readonly criticalOverride: boolean;
    };
    readonly digestSchedule?: {
      readonly daily?: { readonly enabled: boolean; readonly time: string };
      readonly weekly?: {
        readonly enabled: boolean;
        readonly day: string;
        readonly time: string;
      };
      /** @deprecated Use weekdaySlots/weekendSlots. Kept for backward compat. */
      readonly digestTimes?: readonly string[];
      readonly weekdaySlots?: readonly IDigestSlot[];
      readonly weekendSlots?: readonly IDigestSlot[];
      /** Days considered school days (default mon–fri). Lowercase: mon,tue,wed,thu,fri,sat,sun */
      readonly schoolDays?: readonly string[];
      readonly holidayMode?: 'normal' | 'pause' | 'reduced';
      /** Whether digests auto-send on schedule (default true). */
      readonly autoSend?: boolean;
      /** Who receives auto-sent digests: everybody, nobody, or specific emails. */
      readonly recipients?: 'everybody' | 'nobody' | 'specific';
      /** Email addresses to send to when recipients === 'specific'. */
      readonly specificRecipients?: readonly string[];
      /** ISO date YYYY-MM-DD; digests paused until this date. */
      readonly snoozeUntil?: string;
    };
    readonly tone?: 'formal' | 'casual' | 'encouraging';
    readonly frequency?: 'minimal' | 'balanced' | 'proactive';
    /** Daily per-student snapshot email schedule. */
    readonly glanceSchedule?: {
      readonly enabled: boolean;
      readonly time: string;
    };
    /**
     * HH:mm, the account's time zone: when the daily text summary goes out on a school day.
     * Unset: TEXT_SUMMARY_DEFAULT_TIME (16:00).
     */
    readonly textSummaryTime?: string;
  };
  readonly alerts?: {
    readonly gradeDrop?: number;
    readonly daysBeforeDeadline?: number;
    readonly lowGradeThreshold?: number;
    readonly prioritizeHighImpact?: boolean;
    readonly emphasizeWeakSubjects?: boolean;
    readonly celebrateWins?: boolean;
    readonly enabledTypes?: Record<
      string,
      { readonly enabled: boolean; readonly severity: string }
    >;
  };
  /** Dashboard UI preferences (e.g. grade display mode). Synced across devices when user logs in elsewhere. */
  readonly dashboard?: {
    readonly gradeDisplay?: 'letter' | 'score';
    /** ISO time of the last "Not now" on the dashboard's "Get a text each school day" card. */
    readonly textsPromptDismissedAt?: string;
  };
}

export interface IUserDevice {
  readonly deviceId: string;
  readonly type: 'ios' | 'android' | 'web';
  readonly pushToken?: string;
  readonly lastActive: Date;
  readonly audience?: 'parent' | 'student';
  /** Scoped students `_id` when this device is a student login. */
  readonly studentId?: string;
}

export interface IUserSubscription {
  readonly plan: 'free' | 'premium' | 'family';
  readonly status: 'active' | 'cancelled' | 'expired';
  readonly expiresAt?: Date;
}

/** Account kind. Existing documents without `role` are treated as parent. */
export type UserRole = 'parent' | 'student';

export interface IUserData {
  readonly email: string;
  /** Required for password login; OAuth-only users get a random placeholder hash. */
  readonly passwordHash: string;
  readonly name: string;
  /** Defaults to parent. Student logins are parent-provisioned, never public register. */
  readonly role?: UserRole;
  /**
   * Mongo `_id` of the `students` document this login may see.
   * Distinct from `Student.studentId` (external id, e.g. `demo-emma`).
   */
  readonly studentId?: string;
  readonly phone?: string;
  readonly phoneVerified?: boolean;
  /** Whether the user gave explicit consent to receive SMS alerts at registration. */
  readonly smsConsent?: boolean;
  /** Denormalized list of linked OAuth providers (e.g. ['google', 'apple']). */
  readonly oauthProviders?: readonly string[];
  /** IANA timezone (e.g. 'America/New_York'). Used for digest/glance scheduling. */
  readonly timezone?: string;
  readonly preferences?: IUserPreferences;
  readonly devices?: readonly IUserDevice[];
  readonly subscription?: IUserSubscription;
  readonly isSuspended?: boolean;
  readonly suspendedReason?: string;
  readonly suspendedAt?: Date;
  readonly suspendedBy?: string;
  /**
   * When true, client should redirect to reset-password on next login. Also set for an account
   * created by accepting a sharing invitation (random password the person never saw); cleared
   * wherever a password is set or the person signs in through an OAuth provider.
   */
  readonly forcePasswordReset?: boolean;
  /** Email transfer request. When populated, a transfer is pending for this account. */
  readonly emailTransferRequest?: {
    readonly newEmail: string;
    readonly initiatedAt: Date;
    readonly expiresAt: Date;
    readonly oldEmailToken: string;
    readonly newEmailToken: string;
  };
  readonly createdAt?: Date;
  readonly updatedAt?: Date;
}

/**
 * User model representing a parent/guardian or student login.
 */
export class User {
  public readonly _id?: ObjectId;
  public readonly email: string;
  public readonly passwordHash: string;
  public readonly name: string;
  public readonly role: UserRole;
  /** Mongo `_id` of the scoped `students` document when `role` is student. */
  public readonly studentId?: string;
  public readonly phone?: string;
  public readonly phoneVerified: boolean;
  /** Whether the user gave explicit consent to receive SMS alerts at registration. */
  public readonly smsConsent: boolean;
  /** Denormalized list of linked OAuth providers. */
  public readonly oauthProviders: readonly string[];
  /** IANA timezone (e.g. 'America/New_York'). */
  public readonly timezone: string;
  public readonly preferences: IUserPreferences;
  public readonly devices: readonly IUserDevice[];
  public readonly subscription: IUserSubscription;
  public readonly isSuspended: boolean;
  public readonly suspendedReason?: string;
  public readonly suspendedAt?: Date;
  public readonly suspendedBy?: string;
  /** When true, client should redirect to reset-password on next login. */
  public readonly forcePasswordReset: boolean;
  /** Email transfer request. When populated, a transfer is pending for this account. */
  public readonly emailTransferRequest?: {
    readonly newEmail: string;
    readonly initiatedAt: Date;
    readonly expiresAt: Date;
    readonly oldEmailToken: string;
    readonly newEmailToken: string;
  };
  public readonly createdAt: Date;
  public readonly updatedAt: Date;

  constructor(data: IUserData, id?: ObjectId) {
    this._id = id;
    this.email = data.email;
    this.passwordHash = data.passwordHash;
    this.name = data.name;
    this.role = data.role === 'student' ? 'student' : 'parent';
    this.studentId =
      typeof data.studentId === 'string' && data.studentId.length > 0 ? data.studentId : undefined;
    this.oauthProviders = data.oauthProviders ?? [];
    this.timezone = data.timezone ?? 'America/New_York';
    this.phone = data.phone;
    this.phoneVerified = data.phoneVerified ?? false;
    this.smsConsent = data.smsConsent ?? false;
    const defaultPrefs = this._getDefaultPreferences();
    if (!data.preferences && this.smsConsent) {
      // When user consented to SMS at registration, enable SMS notifications by default
      this.preferences = {
        ...defaultPrefs,
        notifications: { ...defaultPrefs.notifications, sms: true },
      };
    } else {
      this.preferences = data.preferences ?? defaultPrefs;
    }
    this.devices = data.devices ?? [];
    this.subscription = data.subscription ?? {
      plan: 'free',
      status: 'active',
    };
    this.isSuspended = data.isSuspended ?? false;
    this.suspendedReason = data.suspendedReason;
    this.suspendedAt = data.suspendedAt;
    this.suspendedBy = data.suspendedBy;
    this.forcePasswordReset = data.forcePasswordReset ?? false;
    this.emailTransferRequest = data.emailTransferRequest;
    this.createdAt = data.createdAt ?? new Date();
    this.updatedAt = data.updatedAt ?? new Date();
  }

  /**
   * Get default user preferences.
   *
   * @returns Default preferences
   */
  private _getDefaultPreferences(): IUserPreferences {
    return {
      notifications: {
        push: true,
        email: true,
        sms: false,
        quietHours: {
          enabled: true,
          start: '22:00',
          end: '07:00',
          criticalOverride: true,
        },
        digestSchedule: {
          daily: { enabled: true, time: '07:00' },
          weekly: { enabled: true, day: 'sunday', time: '18:00' },
          weekdaySlots: [
            { time: '09:00', label: 'Morning', enabled: true },
            { time: '15:00', label: 'Afternoon', enabled: true },
            { time: '20:00', label: 'Evening', enabled: true },
          ],
          weekendSlots: [],
          schoolDays: ['mon', 'tue', 'wed', 'thu', 'fri'],
          holidayMode: 'normal',
        },
        tone: 'encouraging',
        frequency: 'balanced',
        glanceSchedule: { enabled: true, time: '07:00' },
      },
      alerts: {
        gradeDrop: 5,
        daysBeforeDeadline: 2,
        lowGradeThreshold: 80,
        prioritizeHighImpact: true,
        emphasizeWeakSubjects: true,
        celebrateWins: true,
      },
      dashboard: {
        gradeDisplay: 'letter',
      },
    };
  }
}

/**
 * Whether this account asked for texts: it has a number, the opt-in box is ticked and the
 * text switch is on. This is the account's own say. Whether the number may be texted (the
 * consent on record, a STOP reply) is asked where a text is resolved and where it is sent.
 *
 * @param account - The account as the model reads it, or nothing when there is none
 */
export function accountTextsOn(
  account: Pick<User, 'phone' | 'smsConsent' | 'preferences'> | null | undefined
): boolean {
  if (account === null || account === undefined) return false;
  const hasNumber = typeof account.phone === 'string' && account.phone.trim() !== '';
  return (
    hasNumber && account.smsConsent === true && account.preferences?.notifications?.sms === true
  );
}

/**
 * What this account says about texts, as the alert rules read it for the owner and for an
 * adult a student is shared with (`IAccountTexts` on the Student model): whether texts are on
 * (`accountTextsOn`), and the account's number when it has one.
 *
 * @param account - The account as the model reads it, or nothing when there is none
 */
export function accountTexts(
  account: Pick<User, 'phone' | 'smsConsent' | 'preferences'> | null | undefined
): { readonly texts: boolean; readonly phone?: string } {
  const phone = account?.phone?.trim();
  return {
    texts: accountTextsOn(account),
    ...(phone !== undefined && phone !== '' ? { phone } : {}),
  };
}
