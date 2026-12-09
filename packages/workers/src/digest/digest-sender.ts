/* eslint-disable complexity */
/**
 * DigestSender implementation — sends pending digest emails for a user.
 * Follows ISP (M2) and TDD (M1) principles.
 */

import type { Db } from 'mongodb';
import { StudentRepository, type IEmailDigestPendingItem } from '@scholaracle/database';
import { logger } from '../logger';
import { buildDigestEmail, slcRowsOfChildren } from '@scholaracle/agents';
import type {
  IEmailTransport,
  IDigestInsightService,
  IDigestSender,
  IDigestServerAiConsent,
} from './interfaces';
import type { ICommunicationLogData } from '@scholaracle/database';
import { fetchGradeBlocks } from '../shared/grade-block-fetcher';

export class DigestSender implements IDigestSender {
  constructor(
    private readonly _database: Db,
    private readonly _transport: IEmailTransport,
    private readonly _fromEmail: string,
    private readonly _fromName: string,
    private readonly _dashboardBaseUrl: string,
    private readonly _digestRepo: {
      findByUserId(userId: string): Promise<readonly IEmailDigestPendingItem[]>;
      deleteByIds(ids: readonly string[]): Promise<number | void>;
    },
    private readonly _commLogRepo: {
      create(log: ICommunicationLogData): Promise<unknown>;
    },
    private readonly _insightService?: IDigestInsightService,
    /**
     * Whether an email may carry the AI paragraph. Without it there is never a paragraph:
     * the child's data goes to the model only with server AI consent.
     */
    private readonly _serverAiConsent?: IDigestServerAiConsent
  ) {}

  async sendDigestForUser(
    userId: string,
    itemFilter?: (item: IEmailDigestPendingItem) => boolean,
    allowedRecipients?: readonly string[]
  ): Promise<void> {
    let items = await this._digestRepo.findByUserId(userId);
    if (itemFilter) items = items.filter(itemFilter);
    if (items.length === 0) return;

    const byRecipientAndChild = new Map<string, IEmailDigestPendingItem[]>();
    for (const item of items) {
      if (allowedRecipients && !allowedRecipients.includes(item.recipientEmail)) continue;
      const key = `${item.recipientEmail.toLowerCase()}\n${item.studentId ?? ''}`;
      const list = byRecipientAndChild.get(key) ?? ([] as IEmailDigestPendingItem[]);
      list.push(item);
      byRecipientAndChild.set(key, list);
    }

    const sentIds: string[] = [];
    const gradesCache = new Map<string, import('@scholaracle/agents').IGradeBlock[]>();

    for (const recipientItems of byRecipientAndChild.values()) {
      const first = recipientItems[0];
      if (!first) continue;
      const recipientEmail = first.recipientEmail;
      const dashboardUrl =
        first.dashboardUrl ??
        (this._dashboardBaseUrl ? `${this._dashboardBaseUrl}/dashboard` : undefined);

      const isPreview = recipientItems.some((item) => item.preview);
      // A preview is kept in history, not sent: no model call for it.
      const aiInsight = isPreview ? undefined : await this._insightFor(recipientItems, first);

      const childKey = first.studentId ?? '';
      let grades = gradesCache.get(childKey);
      if (grades === undefined) {
        grades = await this._fetchGradeBlocksForChild(first.studentId);
        gradesCache.set(childKey, grades);
      }

      const { subject, html } = buildDigestEmail({
        items: recipientItems,
        dashboardUrl,
        studentName: first.studentName,
        recipientType: first.recipientType,
        aiInsight,
        grades,
        baseUrl: this._dashboardBaseUrl?.replace(/\/$/, '') ?? undefined,
        studentId: first.studentId,
      });
      const text = `${recipientItems.length} alert(s). View your dashboard for details.`;
      const ids = recipientItems
        .map((item) => item._id)
        .filter((id): id is string => typeof id === 'string' && id !== '');

      // The digest is for `userId`: every item kept for it was for that person's address.
      const row = {
        userId,
        recipientUserId: userId,
        channel: 'email' as const,
        type: 'notification' as const,
        subject,
        content: text,
        htmlContent: html,
        recipientEmail,
        templateName: 'email_digest',
        kind: 'digest' as const,
        ...(first.studentId ? { studentIds: [first.studentId] } : {}),
        relatedEntityType: 'student',
        relatedEntityId: first.studentId,
      };

      if (isPreview) {
        await this._commLogRepo.create({
          ...row,
          status: 'preview' as const,
          createdAt: new Date(),
          triggeredBy: 'user_action',
        });
        sentIds.push(...ids);
        continue;
      }

      try {
        await this._transport.send({
          to: recipientEmail,
          from: { email: this._fromEmail, name: this._fromName },
          subject,
          text,
          html,
        });
        await this._commLogRepo.create({
          ...row,
          status: 'sent' as const,
          sentAt: new Date(),
          triggeredBy: 'scheduled',
        });
        sentIds.push(...ids);
      } catch (err) {
        logger.error({ err, recipientEmail, job: 'email-digest' }, 'failed to send digest');
        await this._commLogRepo
          .create({
            ...row,
            status: 'failed' as const,
            failedAt: new Date(),
            failureReason: err instanceof Error ? err.message : String(err),
            triggeredBy: 'scheduled',
          })
          .catch(() => {});
      }
    }
    if (sentIds.length > 0) {
      await this._digestRepo.deleteByIds(sentIds);
    }
  }

  /**
   * The AI paragraph for one email (one recipient, one child), or undefined. Written only when
   * the account the email goes to and the child's account owner both have server AI on.
   * Best-effort: a failure leaves the paragraph out.
   */
  private async _insightFor(
    items: readonly IEmailDigestPendingItem[],
    first: IEmailDigestPendingItem
  ): Promise<string | undefined> {
    if (!this._insightService || !this._serverAiConsent) return undefined;
    try {
      const isAllowed = await this._serverAiConsent.allows({
        recipientEmail: first.recipientEmail,
        ...(first.studentId ? { studentId: first.studentId } : {}),
      });
      if (!isAllowed) return undefined;
      return await this._insightService.generateInsight(items, first.studentName);
    } catch {
      return undefined;
    }
  }

  private async _fetchGradeBlocksForChild(
    studentId: string | undefined
  ): Promise<import('@scholaracle/agents').IGradeBlock[]> {
    if (!studentId || typeof this._database?.collection !== 'function') return [];
    try {
      const student = await new StudentRepository(this._database).findById(studentId);
      if (!student) return [];
      const rows = await slcRowsOfChildren(this._database, student.dataUserId(), [student]);
      if (rows.length === 0) return [];
      return fetchGradeBlocks(
        this._database,
        { deletedAt: null, $or: rows },
        studentId,
        this._dashboardBaseUrl ?? ''
      );
    } catch {
      return [];
    }
  }
}
