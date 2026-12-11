/**
 * Visitor counter (Umami, self-hosted by Noctusoft at pulse.noctusoft.com).
 *
 * It counts visits to the public pages only: home, pricing, the guide,
 * get-app, sign-up and the legal pages, and only on scholarmancy.com (the
 * tracker ignores UAT, dev, Railway names and localhost because of
 * `data-domains`). Signed-in parent and student pages are never counted: the
 * tag is not rendered there, and because the tracker follows in-app
 * navigation, `beforeSend` drops any page view or event from a page that is
 * not on the counted list.
 */
import { GUIDE_PATH } from './seo';

export const COUNTER_SCRIPT_SRC = 'https://pulse.noctusoft.com/p';
export const COUNTER_WEBSITE_ID = 'dd95434f-58c9-430d-88aa-eb9d23c2b5fd';
export const COUNTER_DOMAINS = 'scholarmancy.com';
/** Name of the window function the tracker calls before every send. */
export const COUNTER_BEFORE_SEND = 'scholarmancyCounterBeforeSend';

/** The public pages that are counted. */
export const COUNTED_PATHS: readonly string[] = [
  '/',
  '/pricing',
  GUIDE_PATH,
  '/get-app',
  '/register',
  '/support',
  '/privacy',
  '/terms',
  '/sms',
  '/delete-account',
];

function normalize(pathname: string): string {
  const path = pathname.split(/[?#]/)[0] || '/';
  return path.length > 1 ? path.replace(/\/+$/, '') : path;
}

/** True only for the public pages; signed-in pages are never counted. */
export function isCountedPath(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  return COUNTED_PATHS.includes(normalize(pathname));
}

type CounterPayload = { url?: string } & Record<string, unknown>;

/** Passed to the tracker as `data-before-send`: drops anything sent from a page that is not counted. */
export function counterBeforeSend(_type: string, payload: CounterPayload): CounterPayload | false {
  const raw = payload?.url;
  if (typeof raw !== 'string') return false;
  let pathname: string;
  try {
    pathname = new URL(raw, 'https://scholarmancy.com').pathname;
  } catch {
    return false;
  }
  return isCountedPath(pathname) ? payload : false;
}
