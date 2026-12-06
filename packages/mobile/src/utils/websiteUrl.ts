import { laneFrom, resolveApiBaseUrl } from '../version/deployStamp';

/**
 * The website this build belongs with: the one in front of the API it talks to. The website is
 * where administration and history live; the app opens it in the browser for those.
 * String helpers only: the URL API is banned in RN.
 */
export function websiteOrigin(apiUrl?: string): string {
  const lane = laneFrom(resolveApiBaseUrl(apiUrl));
  if (lane === 'uat') return 'https://web-uat.scholarmancy.com';
  if (lane === 'dev') return 'http://localhost:2800';
  return 'https://scholarmancy.com';
}

/** A page of that website, by its path (`/dashboard/messages`). */
export function websiteUrl(path: string, apiUrl?: string): string {
  const trimmed = path.trim();
  return `${websiteOrigin(apiUrl)}${trimmed.startsWith('/') ? trimmed : `/${trimmed}`}`;
}

/** "Messages to you" on the website: every email, text and notification sent to this adult. */
export const MESSAGES_PATH = '/dashboard/messages';
