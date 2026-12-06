/**
 * A place on this site to send someone after a link or a sign-in: a path such as
 * `/dashboard/students/abc?board=needs_attention#action-board`, never another site.
 *
 * Used for every redirect a visitor or a stored record can influence: the target of a short
 * link, `?redirect=` on /login and /magic, and the path the sign-in middleware sends back.
 * Plain string checks, no URL parsing, so it behaves the same in Node, the browser and React
 * Native (whose URL polyfill never throws and only knows http(s)).
 */

/** Longer than any page on the site; caps what a stored link or a query string can carry. */
export const MAX_RELATIVE_PATH_LENGTH = 2048;

/**
 * A path segment of `.` or `..`, written plainly or percent-encoded. Browsers resolve
 * `%2e%2e` as `..`, so `/%2e%2e/` climbs a level just as `/../` does.
 */
const DOT_SEGMENT = /(?:^|\/)(?:\.|%2e){1,2}(?:\/|$)/i;

/**
 * Control characters and whitespace. Browsers silently drop tabs and newlines from a URL,
 * which turns `/\t/evil.example` into `//evil.example`, another site.
 */
function hasControlOrSpace(value: string): boolean {
  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 0;
    if (code <= 0x20 || (code >= 0x7f && code <= 0x9f)) {
      return true;
    }
  }
  return /\s/.test(value);
}

/**
 * True when `value` is a path on this site that is safe to redirect to.
 *
 * Refused: anything not starting with `/` (absolute URLs, `javascript:`, bare words), `//host`
 * (protocol-relative), any backslash (browsers read `/\host` as `//host`), control characters
 * and whitespace, `.`/`..` segments, and anything longer than MAX_RELATIVE_PATH_LENGTH.
 */
export function isSafeRelativePath(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  if (value.length === 0 || value.length > MAX_RELATIVE_PATH_LENGTH) return false;
  if (!value.startsWith('/') || value.startsWith('//')) return false;
  if (value.includes('\\')) return false;
  if (hasControlOrSpace(value)) return false;
  const path = value.split(/[?#]/, 1)[0] ?? '';
  return !DOT_SEGMENT.test(path);
}
