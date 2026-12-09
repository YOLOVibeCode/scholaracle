/**
 * Interfaces for digest and sync operations (ISP — M2).
 * Small, focused interfaces per concern.
 */

import type { IEmailDigestPendingItem } from '@scholaracle/database';
import type { IEmailTransport as IAgentsEmailTransport } from '@scholaracle/agents';

/**
 * Email transport abstraction (re-export from agents).
 */
export type IEmailTransport = IAgentsEmailTransport;

/**
 * Digest insight generation (optional AI enhancement).
 */
export interface IDigestInsightService {
  generateInsight(
    items: readonly IEmailDigestPendingItem[],
    studentName?: string
  ): Promise<string | undefined>;
}

/**
 * Whether one digest email may carry the AI paragraph (server AI consent): the account the
 * email goes to and the child's account owner must both have server AI on. An address with
 * no account, or an email about no particular child, is not allowed.
 */
export interface IDigestServerAiConsent {
  allows(email: { readonly recipientEmail: string; readonly studentId?: string }): Promise<boolean>;
}

/**
 * Digest sender — sends pending digest for one user.
 */
export interface IDigestSender {
  sendDigestForUser(
    userId: string,
    itemFilter?: (item: IEmailDigestPendingItem) => boolean,
    allowedRecipients?: readonly string[]
  ): Promise<void>;
}

/**
 * Sync trigger — enqueue sync jobs for a student.
 */
export interface ISyncTrigger {
  triggerAllForStudent(studentId: string): Promise<{ jobIds: string[] }>;
}

/**
 * Sync status poller — check if sync jobs have completed.
 */
export interface ISyncStatusPoller {
  getRuns(
    studentId: string,
    limit: number
  ): Promise<ReadonlyArray<{ status: string; createdAt: string }>>;
}

/**
 * Student recipient resolver — find users who receive alerts for a student.
 */
export interface IStudentRecipientResolver {
  resolveRecipients(studentId: string): Promise<string[]>;
}
