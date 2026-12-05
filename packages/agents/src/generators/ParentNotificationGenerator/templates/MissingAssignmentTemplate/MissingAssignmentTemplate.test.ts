import { MissingAssignmentTemplate } from './MissingAssignmentTemplate';
import { Alert, AlertType, buildMissingSummaryData } from '@scholaracle/contracts';
import { ITemplateAction } from '../../../StudentNotificationGenerator/templates';

describe('MissingAssignmentTemplate (Parent)', () => {
  let template: MissingAssignmentTemplate;

  beforeEach(() => {
    template = new MissingAssignmentTemplate();
  });

  describe('generate', () => {
    it('should generate correct subject with student name', () => {
      // Arrange
      const alert = new Alert({
        type: AlertType.MISSING_ASSIGNMENT,
        studentId: 'student-123',
        severity: 'high',
        relatedData: {
          studentName: 'John Doe',
          course: 'Math',
          assignment: 'Homework 5',
          daysAgo: 2,
          points: 25,
          gradeImpact: 5,
          currentGrade: 92,
        },
      });

      // Act
      const result = template.generate(alert);

      // Assert
      expect(result.subject).toContain('Missing:');
      expect(result.subject).toContain('John Doe');
    });

    it('should include student name in body', () => {
      // Arrange
      const alert = new Alert({
        type: AlertType.MISSING_ASSIGNMENT,
        studentId: 'student-123',
        severity: 'high',
        relatedData: {
          studentName: 'John Doe',
          course: 'Math',
          assignment: 'Homework 5',
          daysAgo: 2,
          points: 25,
          gradeImpact: 5,
          currentGrade: 92,
        },
      });

      // Act
      const result = template.generate(alert);

      // Assert
      expect(result.body).toContain('John Doe');
    });

    it('should include course and assignment details', () => {
      // Arrange
      const alert = new Alert({
        type: AlertType.MISSING_ASSIGNMENT,
        studentId: 'student-123',
        severity: 'high',
        relatedData: {
          studentName: 'Jane Smith',
          course: 'Science',
          assignment: 'Lab Report',
          daysAgo: 3,
          points: 50,
          gradeImpact: 10,
          currentGrade: 88,
        },
      });

      // Act
      const result = template.generate(alert);

      // Assert
      expect(result.body).toContain('Science');
      expect(result.body).toContain('Lab Report');
    });

    it('should use concise link-first body with dashboard CTA', () => {
      // Arrange
      const alert = new Alert({
        type: AlertType.MISSING_ASSIGNMENT,
        studentId: 'student-123',
        severity: 'high',
        relatedData: {
          studentName: 'John Doe',
          course: 'Math',
          assignment: 'Homework 5',
          daysAgo: 2,
          points: 25,
          gradeImpact: 5,
          currentGrade: 92,
        },
      });

      // Act
      const result = template.generate(alert);

      // Assert (concise body; detail in dashboard)
      expect(result.body).toContain('John Doe');
      expect(result.body).toContain('Math');
      expect(result.body).toContain('Homework 5');
      expect(result.body).toContain('2 days overdue');
    });

    it('should include assignment URL in actions when provided', () => {
      // Arrange
      const alert = new Alert({
        type: AlertType.MISSING_ASSIGNMENT,
        studentId: 'student-123',
        severity: 'high',
        relatedData: {
          studentName: 'John Doe',
          course: 'Math',
          assignment: 'Homework 5',
          daysAgo: 2,
          points: 25,
          gradeImpact: 5,
          currentGrade: 92,
          assignmentUrl: 'https://canvas.example.com/assignments/123',
        },
      });

      // Act
      const result = template.generate(alert);

      // Assert
      expect(result.actions.length).toBeGreaterThan(0);
      expect(result.actions.some((a: ITemplateAction) => a.label.includes('View'))).toBe(true);
    });

    it('should include days ago information', () => {
      // Arrange
      const alert = new Alert({
        type: AlertType.MISSING_ASSIGNMENT,
        studentId: 'student-123',
        severity: 'high',
        relatedData: {
          studentName: 'John Doe',
          course: 'Math',
          assignment: 'Homework 5',
          daysAgo: 5,
          points: 25,
          gradeImpact: 5,
          currentGrade: 92,
        },
      });

      // Act
      const result = template.generate(alert);

      // Assert
      expect(result.body).toContain('5 days overdue');
    });
  });
  describe('several missing assignments from one sync', () => {
    it('writes one message that lists them, most overdue first', () => {
      const relatedData = buildMissingSummaryData(
        [
          { studentName: 'John Doe', course: 'Math', assignment: 'Homework 5', daysAgo: 1 },
          { studentName: 'John Doe', course: 'Science', assignment: 'Lab 2', daysAgo: 6 },
          { studentName: 'John Doe', course: 'Math', assignment: 'Homework 6', daysAgo: 0 },
        ],
        'John Doe'
      );
      const alert = new Alert({
        type: AlertType.MISSING_ASSIGNMENT,
        studentId: 'student-123',
        severity: 'critical',
        relatedData,
      });

      const result = template.generate(alert);

      expect(result.subject).toBe('John Doe — 3 new missing assignments');
      expect(result.body.split('\n')).toEqual([
        'John Doe has 3 new missing assignments:',
        '• Science: "Lab 2" (6 days overdue)',
        '• Math: "Homework 5" (1 day overdue)',
        '• Math: "Homework 6"',
        '',
        'Open Scholarmancy to see every class.',
      ]);
    });
  });
});
