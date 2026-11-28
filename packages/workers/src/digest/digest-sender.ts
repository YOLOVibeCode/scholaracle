/* eslint-disable complexity */
/**
 * DigestSender implementation — sends pending digest emails for a user.
 * Follows ISP (M2) and TDD (M1) principles.
 */

import type { Db } from 'mongodb';
import { StudentRepository, type IEmailDigestPendingItem } from '@scholaracle/database';
import { logger } from '../logger';
import { buildDigestEmail, slcRowsOfChildren } from '@scholaracle/agents';
import type { IEmailTransport, IDigestInsightService, IDigestSender } from './interfaces';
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
    private readonly _insightService?: IDigestInsightService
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

      let aiInsight: string | undefined;
      if (this._insightService) {
        try {
          aiInsight = await this._insightService.generateInsight(recipientItems, first.studentName);
        } catch {
          // best-effort
        }
      }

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
      const isPreview = recipientItems.some((item) => item.preview);
      const ids = recipientItems
        .map((item) => item._id)
        .filter((id): id is string => typeof id === 'string' && id !== '');

      if (isPreview) {
        await this._commLogRepo.create({
          userId,
          channel: 'email' as const,
          type: 'notification' as const,
          subject,
          content: text,
          htmlContent: html,
          recipientEmail,
          status: 'preview' as const,
          createdAt: new Date(),
          triggeredBy: 'user_action',
          templateName: 'email_digest',
          relatedEntityType: 'student',
          relatedEntityId: first.studentId,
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
          userId,
          channel: 'email' as const,
          type: 'notification' as const,
          subject,
          content: text,
          htmlContent: html,
          recipientEmail,
          status: 'sent' as const,
          sentAt: new Date(),
          triggeredBy: 'scheduled',
          templateName: 'email_digest',
          relatedEntityType: 'student',
          relatedEntityId: first.studentId,
        });
        sentIds.push(...ids);
      } catch (err) {
        logger.error({ err, recipientEmail, job: 'email-digest' }, 'failed to send digest');
        await this._commLogRepo
          .create({
            userId,
            channel: 'email' as const,
            type: 'notification' as const,
            subject,
            content: text,
            htmlContent: html,
            recipientEmail,
            status: 'failed' as const,
            failedAt: new Date(),
            failureReason: err instanceof Error ? err.message : String(err),
            triggeredBy: 'scheduled',
            templateName: 'email_digest',
            relatedEntityType: 'student',
            relatedEntityId: first.studentId,
          })
          .catch(() => {});
      }
    }
    if (sentIds.length > 0) {
      await this._digestRepo.deleteByIds(sentIds);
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
