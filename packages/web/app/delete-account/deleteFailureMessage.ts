import { ApiClientError } from '@/lib/api/client';

/** Plain-language message for a failed deletion. Pure so it can be tested. */
export function deleteFailureMessage(err: unknown): string {
  if (err instanceof ApiClientError && err.status === 401) {
    return 'That password did not match your account. Check it and try again.';
  }
  // The store could not be told to stop billing: the server says so in words meant for
  // the person, and nothing was deleted.
  if (err instanceof ApiClientError && err.status === 502 && err.message.trim() !== '') {
    return err.message;
  }
  return 'Could not delete your account. Nothing was deleted. Please try again.';
}
