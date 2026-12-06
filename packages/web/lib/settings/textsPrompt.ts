/**
 * The dashboard's "Get a text each school day" card: who sees it and for how long "Not now"
 * hides it. Pure: no React, no network.
 */
import { TEXTS_PROMPT_SNOOZE_DAYS } from '@scholaracle/contracts';
import type { IUserSettingsResponse } from '@/lib/api/settings';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Whether the account has texts on (the API's `accountTextsOn`): a mobile number, the opt-in
 * box ticked and the SMS switch on. Undefined when the settings carry no profile (they did not
 * load), so nothing is said about it.
 */
export function settingsTextsOn(settings: IUserSettingsResponse): boolean | undefined {
  const profile = settings.profile;
  if (profile === undefined) return undefined;
  const hasNumber = (profile.phone ?? '').trim() !== '';
  return hasNumber && profile.smsConsent === true && settings.notifications.sms === true;
}

/** Whether a "Not now" at this ISO time still hides the card at `now`. */
export function textsPromptSnoozed(dismissedAt: string | null | undefined, now: Date): boolean {
  if (typeof dismissedAt !== 'string') return false;
  const at = Date.parse(dismissedAt);
  if (Number.isNaN(at)) return false;
  return now.getTime() - at < TEXTS_PROMPT_SNOOZE_DAYS * DAY_MS;
}

export interface ITextsPromptInput {
  /** What GET /api/settings said, or null while it loads. */
  readonly settings: IUserSettingsResponse | null;
  /** The person follows at least one child, as owner or as an adult it is shared with. */
  readonly followsChildren: boolean;
  readonly now: Date;
}

/**
 * Show the card to a parent who follows a child, whose texts are not on, and who has not
 * chosen "Not now" in the last TEXTS_PROMPT_SNOOZE_DAYS days. Never while the settings load or
 * when they could not be read.
 */
export function shouldShowTextsPrompt(input: ITextsPromptInput): boolean {
  if (input.settings === null || !input.followsChildren) return false;
  const textsOn = settingsTextsOn(input.settings);
  if (textsOn !== false) return false;
  return !textsPromptSnoozed(input.settings.dashboard?.textsPromptDismissedAt, input.now);
}
