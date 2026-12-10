import { apiClient } from '@/lib/api/client';

/** How long a buyer waits on the renewal before leaving for the store anyway. */
export const LEAVE_FOR_STORE_WAIT_MS = 3000;

/**
 * Send the buyer to a page on the store (checkout, card update).
 *
 * The sign-in cookie the site's middleware reads lasts 15 minutes, and nothing renews it while
 * the buyer is on the store's page. A buyer whose cookie was 12 minutes old when they left came
 * back from paying to a password prompt. Renewing first gives them the full 15 minutes.
 *
 * The renewal is a courtesy: a refusal, a failure or a slow answer never keeps the buyer here.
 */
export async function leaveForStore(
  url: string,
  go: (to: string) => void = (to) => {
    window.location.href = to;
  }
): Promise<void> {
  try {
    await Promise.race([
      apiClient.renewSession(),
      new Promise<void>((resolve) => setTimeout(resolve, LEAVE_FOR_STORE_WAIT_MS)),
    ]);
  } catch {
    // Leave anyway.
  }
  go(url);
}
