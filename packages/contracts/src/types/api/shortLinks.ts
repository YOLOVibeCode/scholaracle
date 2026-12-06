/**
 * Wire contracts for short personal links in text messages: `https://<web origin>/s/<code>`.
 *
 * A link belongs to one recipient (a parent account: the owner or a shared adult) and opens one
 * page of the site. When it was made with `signIn`, the first tap within
 * SHORT_LINK_SIGN_IN_WINDOW_HOURS signs that recipient in; after that, or once the window has
 * passed, the link still opens the page for SHORT_LINK_LIFETIME_DAYS and asks them to sign in
 * first. The web's `/s/<code>` route asks the API where to send the visitor:
 *
 * GET /api/short-links/:code/resolve (public, rate-limited) → IShortLinkResolveResponse, or 404
 * for a code that is unknown or past its 30 days.
 */
import { isSafeRelativePath } from '../../utils/safeRelativePath';

export const SHORT_LINK_CODE_LENGTH = 10;

/** Base62: letters and digits only, so the code survives any text-message app unchanged. */
export const SHORT_LINK_CODE_ALPHABET =
  '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

const SHORT_LINK_CODE_PATTERN = /^[0-9A-Za-z]{10}$/;

/** How long a link opens its page. The database removes it after that (TTL on `expiresAt`). */
export const SHORT_LINK_LIFETIME_DAYS = 30;

/** How long after it was made a `signIn` link can still sign its recipient in (once). */
export const SHORT_LINK_SIGN_IN_WINDOW_HOURS = 24;

/** What a link was sent in. Recorded with each link; add a kind when a new message uses links. */
export const SHORT_LINK_KINDS = ['text_summary', 'missing_summary', 'alert'] as const;
export type ShortLinkKind = (typeof SHORT_LINK_KINDS)[number];

export const SHORT_LINK_RESOLVE_RESPONSE_KEYS = ['redirect'] as const;

/** GET /api/short-links/:code/resolve */
export interface IShortLinkResolveResponse {
  /**
   * A path on the web origin: the link's page, or `/login?magic=<token>&redirect=<page>` when this
   * tap signs the recipient in. Always passes `isSafeRelativePath`.
   */
  readonly redirect: string;
}

export function isShortLinkCode(value: unknown): value is string {
  return typeof value === 'string' && SHORT_LINK_CODE_PATTERN.test(value);
}

export function isShortLinkKind(value: unknown): value is ShortLinkKind {
  return typeof value === 'string' && (SHORT_LINK_KINDS as readonly string[]).includes(value);
}

/**
 * A page a short link may open: a safe path on this site (`isSafeRelativePath`) that is not
 * itself a short link, so one link can never bounce to another.
 */
export function isShortLinkTargetPath(value: unknown): value is string {
  if (!isSafeRelativePath(value)) return false;
  const path = value.split(/[?#]/, 1)[0] ?? '';
  return path !== '/s' && !path.startsWith('/s/');
}
