import type { Db } from 'mongodb';
import type { IEmailTransport } from '@scholaracle/agents';
import { buildGlanceEmail } from '@scholaracle/agents';
import type { ICommunicationLogData } from '@scholaracle/database';
import type { GlanceInsightService, IGlanceInsightInput } from '@scholaracle/agents';
import { fetchGlanceData, type IGlanceChild } from './glance-data-fetcher';
import { logger } from '../logger';

export class GlanceSender {
  constructor(
    private readonly _database: Db,
    private readonly _transport: IEmailTransport,
    private readonly _fromEmail: string,
    private readonly _fromName: string,
    private readonly _dashboardBaseUrl: string,
    private readonly _commLogRepo: {
      create(log: ICommunicationLogData): Promise<unknown>;
    },
    private readonly _insightService?: GlanceInsightService
  ) {}

  /**
   * @param userId - the account whose glance setting this is (the row is kept under it)
   * @param recipientUserId - the account that owns `recipientEmail`, when one does: the
   *   glance is in that person's "Messages to you"
   */
  async sendGlanceForStudent(
    userId: string,
    child: IGlanceChild,
    recipientEmail: string,
    recipientType?: 'parent' | 'student',
    recipientUserId?: string
  ): Promise<void> {
    const { id: studentId, name: studentName } = child;
    const data = await fetchGlanceData(this._database, child, this._dashboardBaseUrl ?? '');

    let aiInsight: string | undefined;
    if (this._insightService) {
      try {
        const lowestGrade = data.grades.length > 0 ? data.grades[0] : undefined;
        const input: IGlanceInsightInput = {
          studentName,
          gradeCount: data.grades.length,
          lowestGradePercent: lowestGrade?.percentGrade,
          lowestGradeCourse: lowestGrade?.courseName,
          missingCount: data.missingAssignments.length,
          upcomingCount: data.upcomingDeadlines.length,
          missingTitles: data.missingAssignments.map((a) => a.title),
        };
        aiInsight = await this._insightService.generateInsight(input);
      } catch {
        // best-effort
      }
    }

    const dashboardUrl = this._dashboardBaseUrl
      ? `${this._dashboardBaseUrl.replace(/\/$/, '')}/dashboard/students/${studentId}/view`
      : undefined;

    const { subject, html } = buildGlanceEmail({
      studentName,
      grades: data.grades,
      missingAssignments: data.missingAssignments,
      upcomingDeadlines: data.upcomingDeadlines,
      aiInsight,
      dashboardUrl,
      recipientType,
      ...(child.timeZone !== undefined ? { timeZone: child.timeZone } : {}),
    });

    const text = `${studentName}'s daily snapshot. ${data.missingAssignments.length} missing assignment(s).`;
    const row = {
      userId,
      ...(recipientUserId ? { recipientUserId } : {}),
      channel: 'email' as const,
      type: 'notification' as const,
      subject,
      content: text,
      htmlContent: html,
      recipientEmail,
      triggeredBy: 'scheduled' as const,
      templateName: 'email_glance',
      kind: 'glance' as const,
      studentIds: [studentId],
      relatedEntityType: 'student',
      relatedEntityId: studentId,
    };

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
      });
    } catch (err) {
      logger.error(
        { err, studentId, recipientEmail, job: 'glance-email' },
        'failed to send glance email'
      );
      await this._commLogRepo
        .create({
          ...row,
          status: 'failed' as const,
          failedAt: new Date(),
          failureReason: err instanceof Error ? err.message : String(err),
        })
        .catch(() => {});
    }
  }
}
