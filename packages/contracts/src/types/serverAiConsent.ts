/**
 * Purpose key for server-side AI on a child's synced academic data (D18): linking course
 * files to assignments, the short AI summaries of grades and the agenda, and the AI
 * paragraph in digest and morning emails.
 *
 * Each of those runs only when both the child's account owner and the person who will see
 * the result have this switch on. No row means off.
 */
export const SERVER_AI_CONSENT_PURPOSE = 'server_ai';

/**
 * Bumped when settings checkbox / policy copy for server AI changes. Only recorded with an
 * opt-in; a switch turned on under an earlier version still counts.
 *
 * 2026-12-09: the one switch now also covers grade and agenda summaries and the AI paragraph
 * in digest and morning emails (before: linking course files only).
 */
export const SERVER_AI_CONSENT_TEXT_VERSION = '2026-12-09';

/** Short label for settings UI and logs. */
export const SERVER_AI_CONSENT_LABEL =
  "Use AI on Scholarmancy servers to link course files to assignments, write short summaries of grades and the agenda, and add an AI paragraph to digest and morning emails. For a shared child, it runs only when you and the child's account owner both turn this on.";

export interface IServerAiConsentRecord {
  readonly userId: string;
  readonly purpose: string;
  readonly consentTextVersion: string;
  readonly source: string;
  readonly ipAddress?: string;
  readonly userAgent?: string;
  readonly consentedAt?: Date;
  readonly revokedAt?: Date;
  readonly createdAt?: Date;
  readonly updatedAt?: Date;
}
