import { INotificationGenerator } from '@scholaracle/interfaces';
import {
  Notification,
  Alert,
  AlertType,
  AgentType,
  NotificationPriority,
  NotificationError,
} from '@scholaracle/contracts';
import {
  MissingAssignmentTemplate,
  DeadlineTemplate,
  GradeDropTemplate,
  TestTemplate,
  WorkloadTemplate,
  PositiveTemplate,
  RecommendationTemplate,
  StudentNeedsHelpTemplate,
  ITemplateResult,
} from './templates';
// Grades go to the adults only (alert-audience); the student side holds the parent template so
// every alert type has one, and is never sent this type.
import { TermSummaryTemplate } from '../ParentNotificationGenerator/templates';

/**
 * Generates student-facing notifications from alerts.
 * Uses direct, clear messaging telling students what to do.
 */
export class StudentNotificationGenerator implements INotificationGenerator {
  private readonly _templates: Record<
    AlertType,
    | MissingAssignmentTemplate
    | DeadlineTemplate
    | GradeDropTemplate
    | TestTemplate
    | WorkloadTemplate
    | PositiveTemplate
    | RecommendationTemplate
    | StudentNeedsHelpTemplate
    | TermSummaryTemplate
  >;

  constructor() {
    this._templates = {
      [AlertType.MISSING_ASSIGNMENT]: new MissingAssignmentTemplate(),
      [AlertType.DEADLINE]: new DeadlineTemplate(),
      [AlertType.GRADE_DROP]: new GradeDropTemplate(),
      [AlertType.TEST]: new TestTemplate(),
      [AlertType.WORKLOAD]: new WorkloadTemplate(),
      [AlertType.POSITIVE]: new PositiveTemplate(),
      [AlertType.RECOMMENDATION]: new RecommendationTemplate(),
      [AlertType.STUDENT_NEEDS_HELP]: new StudentNeedsHelpTemplate(),
      [AlertType.TERM_SUMMARY]: new TermSummaryTemplate(),
    };
  }

  /**
   * Generate a notification from an alert.
   *
   * @param alert - The alert that triggered this notification
   * @returns A notification ready for delivery
   * @throws {NotificationError} If alert type is not supported
   */
  public generate(alert: Alert): Notification {
    const template = this._templates[alert.type];

    if (!template) {
      throw new NotificationError(
        `No template found for alert type: ${alert.type}`,
        'TEMPLATE_NOT_FOUND'
      );
    }

    const templateResult: ITemplateResult = template.generate(alert);
    const { subject, body, actions } = templateResult;

    return new Notification({
      agentType: AgentType.STUDENT,
      studentId: alert.studentId,
      userId: alert.studentId, // Student is the user
      subject,
      body,
      priority: this._mapSeverityToPriority(alert.severity),
      triggerType: alert.type,
      triggerData: alert.relatedData,
      actions: actions.map((action) => ({
        label: action.label,
        type: action.type,
        url: action.url,
      })),
    });
  }

  private _mapSeverityToPriority(severity: string): NotificationPriority {
    switch (severity.toLowerCase()) {
      case 'critical':
        return NotificationPriority.CRITICAL;
      case 'high':
        return NotificationPriority.HIGH;
      case 'medium':
        return NotificationPriority.MEDIUM;
      case 'low':
        return NotificationPriority.LOW;
      default:
        return NotificationPriority.MEDIUM;
    }
  }
}
