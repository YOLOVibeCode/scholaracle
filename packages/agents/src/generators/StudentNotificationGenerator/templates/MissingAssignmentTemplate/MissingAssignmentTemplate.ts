import { Alert, readMissingSummary, missingSummaryLines } from '@scholaracle/contracts';

export interface ITemplateResult {
  readonly subject: string;
  readonly body: string;
  readonly actions: ITemplateAction[];
}

export interface ITemplateAction {
  readonly label: string;
  readonly type: 'link' | 'button';
  readonly url?: string;
  readonly action?: string;
}

/**
 * Template for generating student notifications about missing assignments.
 * Direct, clear messaging telling student what to do. Several found in one sync make one
 * message with the list, oldest first, so the student starts with what is most overdue.
 */
export class MissingAssignmentTemplate {
  public generate(alert: Alert): ITemplateResult {
    const rd = alert.relatedData as Record<string, unknown>;
    const summary = readMissingSummary(rd);
    if (summary) {
      return {
        subject: `${summary.count} assignments are marked missing`,
        body: [
          `${summary.count} assignments are marked missing. Start with the first one:`,
          ...missingSummaryLines(summary),
          '',
          'Check your portal and turn in what you can.',
        ].join('\n'),
        actions: [],
      };
    }

    const course = (rd['course'] as string) ?? (rd['courseExternalId'] as string) ?? 'a course';
    const assignment = (rd['assignment'] as string) ?? (rd['title'] as string) ?? 'an assignment';
    const daysAgo =
      typeof rd['daysAgo'] === 'number' ? rd['daysAgo'] : this._calcDaysAgo(rd['dueAt'] as string);

    const overduePart = daysAgo > 0 ? ` — ${daysAgo} day${daysAgo === 1 ? '' : 's'} overdue` : '';
    const body = `${course}: "${assignment}"${overduePart}. Check your portal and submit if possible.`;
    const subject = `Missing: ${assignment} (${course})`;

    const actions: ITemplateAction[] = [];
    if (rd['assignmentUrl']) {
      actions.push({ label: 'Submit Now', type: 'link', url: rd['assignmentUrl'] as string });
    }

    return { subject, body, actions };
  }

  private _calcDaysAgo(dueAt?: string): number {
    if (!dueAt) return 0;
    return Math.max(0, Math.round((Date.now() - new Date(dueAt).getTime()) / 86_400_000));
  }
}
