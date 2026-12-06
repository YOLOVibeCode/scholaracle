/**
 * Wire contract for GET/PUT /api/settings (notification + alert preferences).
 *
 * Server is source of truth: packages/api/src/routes/settings/settings.ts.
 */

export interface ISettingsQuietHours {
  readonly enabled: boolean;
  /** HH:mm, 24-hour. */
  readonly start: string;
  /** HH:mm, 24-hour. */
  readonly end: string;
  readonly criticalOverride: boolean;
}

export interface ISettingsDigestSchedule {
  readonly daily?: { readonly enabled: boolean; readonly time: string };
  readonly weekly?: {
    readonly enabled: boolean;
    readonly day: string;
    readonly time: string;
  };
}

/** When the daily text summary goes out on a school day when nothing else says. */
export const TEXT_SUMMARY_DEFAULT_TIME = '16:00';

const CLOCK_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** A time of day as Settings saves it: `HH:mm`, 24-hour, 00:00 to 23:59. */
export function isClockTime(value: unknown): value is string {
  return typeof value === 'string' && CLOCK_TIME.test(value);
}

export interface ISettingsNotifications {
  readonly push: boolean;
  readonly email: boolean;
  readonly sms: boolean;
  readonly inApp?: boolean;
  readonly quietHours?: ISettingsQuietHours;
  readonly digestSchedule?: ISettingsDigestSchedule;
  /**
   * HH:mm in the account's time zone: when the daily text summary goes out on a school day
   * (TEXT_SUMMARY_DEFAULT_TIME when never set). Quiet hours still hold it.
   */
  readonly textSummaryTime?: string;
}

export interface ISettingsAlertTypePref {
  readonly enabled: boolean;
  readonly severity: string;
}

export interface ISettingsAlerts {
  readonly gradeDrop: number;
  readonly daysBeforeDeadline: number;
  readonly lowGradeThreshold: number;
  readonly enabledTypes?: Readonly<Record<string, ISettingsAlertTypePref>>;
}

/**
 * The id of the Settings section that holds the mobile number and the text opt-in. Emails and
 * the dashboard's "Get a text each school day" card link to it (`TEXTS_SETTINGS_PATH`).
 */
export const TEXTS_SETTINGS_ANCHOR = 'phone';

/** Settings, scrolled to the mobile number and the text opt-in. */
export const TEXTS_SETTINGS_PATH = `/dashboard/settings#${TEXTS_SETTINGS_ANCHOR}`;

/**
 * How long "Not now" hides the dashboard's "Get a text each school day" card, in days.
 */
export const TEXTS_PROMPT_SNOOZE_DAYS = 14;

/** Dashboard choices GET/PUT /api/settings keeps per account (`dashboard`). */
export interface ISettingsDashboard {
  readonly gradeDisplay?: 'letter' | 'score';
  /**
   * ISO time the person last chose "Not now" on the "Get a text each school day" card; absent
   * when they never did. PUT takes an ISO time (a future one is kept as now) or null to clear.
   */
  readonly textsPromptDismissedAt?: string;
}

/** Subset of the GET /api/settings response the notification screens read. */
/** Account fields GET /api/settings returns beside the preferences. */
export interface IUserSettingsProfile {
  readonly name?: string;
  readonly email?: string;
  /** E.164, or '' when none is on file. */
  readonly phone: string;
  /** True once the parent ticked the text-message consent box. */
  readonly smsConsent: boolean;
}

export interface IUserSettingsResponse {
  /** IANA timezone. */
  readonly timezone?: string;
  readonly profile?: IUserSettingsProfile;
  readonly dashboard?: ISettingsDashboard;
  readonly notifications: ISettingsNotifications;
  readonly alerts: ISettingsAlerts;
}

/**
 * Body of PUT /api/settings. Every field is optional and merged server-side;
 * `quietHours` and each `digestSchedule` sub-object replace wholesale.
 */
export interface IUserSettingsUpdateRequest {
  readonly timezone?: string;
  readonly notifications?: Partial<Omit<ISettingsNotifications, 'inApp'>>;
  readonly alerts?: Partial<ISettingsAlerts>;
  /** Phone number and text-message consent; the server records the opt-in when consent is true. */
  readonly profile?: { readonly phone?: string; readonly smsConsent?: boolean };
  /** `textsPromptDismissedAt: null` clears a "Not now". */
  readonly dashboard?: {
    readonly gradeDisplay?: 'letter' | 'score';
    readonly textsPromptDismissedAt?: string | null;
  };
}
