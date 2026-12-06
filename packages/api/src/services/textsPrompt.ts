import { TEXTS_SETTINGS_PATH } from '@scholaracle/contracts';
import { accountTextsOn, type User } from '@scholaracle/database';

/**
 * The paragraph the sign-in link and sharing invitation emails carry for an adult whose texts
 * are not on: no account yet, no mobile number, or no text opt-in. It only links to Settings;
 * the opt-in itself is given there (`smsConsentOnSave`), never by the email.
 */
export const TEXTS_PROMPT_SENTENCE =
  "Want a short text each school day with what's missing? After you sign in, add your mobile number in Settings and turn on texts.";

/** The account fields that decide the paragraph. */
export type TextsPromptAccount = Pick<User, 'role' | 'phone' | 'smsConsent' | 'preferences'>;

/** What the prompt needs to find the recipient's account. */
export interface ITextsPromptUsers {
  findById(id: string): Promise<TextsPromptAccount | null>;
  findByEmail(email: string): Promise<TextsPromptAccount | null>;
}

/** Settings at the mobile number and text opt-in, on this web origin. */
export function textsSettingsUrl(baseUrl: string): string {
  return `${baseUrl.replace(/\/+$/, '')}${TEXTS_SETTINGS_PATH}`;
}

/**
 * Whether an email to this adult asks them to add a number and turn texts on: yes when there
 * is no account yet or the account's texts are not on (`accountTextsOn`); never for a
 * student's login.
 */
export function wantsTextsPrompt(account: TextsPromptAccount | null | undefined): boolean {
  if (account === null || account === undefined) return true;
  if (account.role === 'student') return false;
  return !accountTextsOn(account);
}

/**
 * The Settings link for the paragraph, or undefined when the email goes without it. The
 * account is the one with this id, else the one with this address. A lookup that fails leaves
 * the paragraph out: the email is said only about what is known.
 */
export async function textsPromptUrlFor(
  users: ITextsPromptUsers,
  recipient: { readonly userId?: string | null; readonly email: string },
  baseUrl: string
): Promise<string | undefined> {
  let account: TextsPromptAccount | null;
  try {
    account = recipient.userId
      ? await users.findById(recipient.userId)
      : await users.findByEmail(recipient.email);
  } catch {
    return undefined;
  }
  return wantsTextsPrompt(account) ? textsSettingsUrl(baseUrl) : undefined;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** The paragraph as HTML: the sentence, with "Settings" linking to the phone section. */
export function textsPromptHtml(settingsUrl: string): string {
  const linked = TEXTS_PROMPT_SENTENCE.replace(
    'in Settings',
    `in <a href="${escapeHtml(settingsUrl)}">Settings</a>`
  );
  return `<p>${linked}</p>`;
}

/** The paragraph as plain text: the sentence, then the Settings link on its own line. */
export function textsPromptText(settingsUrl: string): readonly string[] {
  return [TEXTS_PROMPT_SENTENCE, settingsUrl];
}
