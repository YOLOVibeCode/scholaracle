import { Alert } from '@scholaracle/contracts';
import type { ITemplateResult, ITemplateAction } from '..';
import { termMarkLabel, type ITermSummaryData } from '../../../../termSummary/composeTermSummary';

/** The email for a closed grading period, or for newly posted semester / exam / final marks. */
export class TermSummaryTemplate {
  public generate(alert: Alert): ITemplateResult {
    const data = alert.relatedData as unknown as ITermSummaryData;
    const first = data.studentName.trim().split(/\s+/)[0] || 'Your student';

    let subject: string;
    let body: string;
    if (data.kind === 'marks') {
      subject = `${first}'s semester and exam marks are posted`;
      const lines = data.marks.map((m) => `- ${m.course}: ${termMarkLabel(m.label)} ${m.value}`);
      body = `${data.studentName}'s school posted new marks:\n\n${lines.join('\n')}`;
    } else {
      subject = `${first}'s ${data.termName ?? ''} grades are final`.replace(/\s+/g, ' ');
      const lines = data.classes.map((c) => {
        if (c.isThin)
          return `- ${c.course}: ${Math.round(c.percent)}% (too few graded scores to count on)`;
        const before =
          c.previousPercent !== undefined
            ? ` (was ${Math.round(c.previousPercent)}% last period)`
            : '';
        return `- ${c.course}: ${Math.round(c.percent)}%${before}`;
      });
      body =
        `The school closed ${data.studentName}'s ${data.termName ?? ''} grading period. ` +
        'Here is where each class ended. Classes that moved 10 points or more are listed first.\n\n' +
        `${lines.join('\n')}\n\nSemester and exam marks appear on each class page once the school posts them.`;
    }

    const actions: ITemplateAction[] = [];
    if (data.dashboardUrl) {
      actions.push({ label: 'Open the Grades page', type: 'link', url: data.dashboardUrl });
    }
    return { subject, body, actions };
  }
}
