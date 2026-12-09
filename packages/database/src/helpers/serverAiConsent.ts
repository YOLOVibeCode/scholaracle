import type { Db } from 'mongodb';
import { SERVER_AI_CONSENT_PURPOSE } from '@scholaracle/contracts';
import { ServerAiConsentRepository } from '../repositories/ServerAiConsentRepository/ServerAiConsentRepository';

/**
 * Server-side AI on a child's data runs only when every account involved has the server AI
 * switch on (`consents`, purpose `server_ai`; no row means off). For a summary or an email
 * paragraph that is the child's account owner (`Student.dataUserId()`) and the person who
 * will see the result (the viewer of a page, the account an email goes to). When the viewer
 * is the owner, that is one check.
 *
 * An empty list, or an account that could not be resolved (a blank id), never allows.
 */
export async function serverAiConsentAllows(
  database: Db,
  userIds: readonly (string | null | undefined)[]
): Promise<boolean> {
  if (userIds.length === 0) return false;
  const distinct = new Set<string>();
  for (const userId of userIds) {
    if (typeof userId !== 'string' || userId.trim() === '') return false;
    distinct.add(userId);
  }
  const consented = await serverAiConsentedUserIds(database, [...distinct]);
  return consented.size === distinct.size;
}

/** The accounts among `userIds` that have the server AI switch on. */
export async function serverAiConsentedUserIds(
  database: Db,
  userIds: readonly string[]
): Promise<Set<string>> {
  const repo = new ServerAiConsentRepository(database);
  const consented = new Set<string>();
  for (const userId of new Set(userIds)) {
    if (userId.trim() === '') continue;
    if (await repo.hasActiveConsent(userId, SERVER_AI_CONSENT_PURPOSE)) consented.add(userId);
  }
  return consented;
}

/** The same check, for code that is handed it rather than a database (email senders). */
export interface IServerAiConsentGate {
  /** True only when every account listed has the server AI switch on. */
  allows(userIds: readonly (string | null | undefined)[]): Promise<boolean>;
}

export function serverAiConsentGate(database: Db): IServerAiConsentGate {
  return { allows: (userIds) => serverAiConsentAllows(database, userIds) };
}
