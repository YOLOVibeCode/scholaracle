import { laneFrom, resolveApiBaseUrl } from '../version/deployStamp';

const PRODUCTION_WEBSITE = 'https://scholarmancy.com';
const TEST_WEBSITE = 'https://web-uat.scholarmancy.com';

/**
 * The website this build belongs with: the one in front of the API it talks to. The website is
 * where administration and history live; the app opens it in the browser for those.
 * String helpers only: the URL API is banned in RN.
 */
export function websiteOrigin(apiUrl?: string): string {
  const lane = laneFrom(resolveApiBaseUrl(apiUrl));
  if (lane === 'uat') return TEST_WEBSITE;
  if (lane === 'dev') return 'http://localhost:2800';
  return PRODUCTION_WEBSITE;
}

/**
 * The website where the account this build signs in to keeps its plan. A build on the test
 * server opens the test website, because a plan changed on scholarmancy.com belongs to a
 * different account. Every other build opens scholarmancy.com: production, a local API, an API
 * this build does not know, or none set. A plan link never opens localhost.
 */
export function planWebsiteOrigin(apiUrl?: string): string {
  return laneFrom(resolveApiBaseUrl(apiUrl)) === 'uat' ? TEST_WEBSITE : PRODUCTION_WEBSITE;
}

/** A page of that website, by its path (`/dashboard/messages`). */
export function websiteUrl(path: string, apiUrl?: string): string {
  const trimmed = path.trim();
  return `${websiteOrigin(apiUrl)}${trimmed.startsWith('/') ? trimmed : `/${trimmed}`}`;
}

/** "Messages to you" on the website: every email, text and notification sent to this adult. */
export const MESSAGES_PATH = '/dashboard/messages';

/** Where a parent manages the school portals an account syncs from. */
export const SOURCES_PATH = '/dashboard/sources';
