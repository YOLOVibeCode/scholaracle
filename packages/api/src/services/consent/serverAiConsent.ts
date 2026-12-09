import type { Db } from 'mongodb';
import { serverAiConsentAllows, serverAiConsentedUserIds } from '@scholaracle/database';

/** Whether this one account has the server AI switch on (no row is off). */
export async function hasServerAiConsent(database: Db, userId: string): Promise<boolean> {
  return serverAiConsentAllows(database, [userId]);
}

/**
 * Whether AI may run on a child's data for someone: the child's account owner and the
 * person who will see the result must both have the switch on. Pass both; when they are the
 * same account it is one check. A missing id never allows.
 */
export async function hasServerAiConsentForAll(
  database: Db,
  userIds: readonly (string | null | undefined)[]
): Promise<boolean> {
  return serverAiConsentAllows(database, userIds);
}

/** The accounts among `userIds` that have the server AI switch on. */
export async function serverAiConsentedAccounts(
  database: Db,
  userIds: readonly string[]
): Promise<Set<string>> {
  return serverAiConsentedUserIds(database, userIds);
}
