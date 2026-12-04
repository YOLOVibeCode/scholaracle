import { MissingAssignmentTemplate } from './MissingAssignmentTemplate';
import { Alert, AlertType, buildMissingSummaryData } from '@scholaracle/contracts';

describe('MissingAssignmentTemplate', () => {
  let template: MissingAssignmentTemplate;

  beforeEach(() => {
    template = new MissingAssignmentTemplate();
  });

  describe('generate', () => {
    it('should generate correct subject', () => {
      // Arrange
      const alert = new Alert({
        type: AlertType.MISSING_ASSIGNMENT,
        studentId: 'student-123',
        severity: 'high',
        relatedData: {
          course: 'Math',
          assignment: 'Homework 5',
          daysAgo: 2,
          points: 25,
        },
      });

      // Act
      const result = template.generate(alert);

      // Assert
      expect(result.subject).toContain('Missing:');
    });

    it('should include course name in body', () => {
      // Arrange
      const alert = new Alert({
        type: AlertType.MISSING_ASSIGNMENT,
        studentId: 'student-123',
        severity: 'high',
        relatedData: {
          course: 'Math',
          assignment: 'Homework 5',
          daysAgo: 2,
          points: 25,
        },
      });

      // Act
      const result = template.generate(alert);

      // Assert
      expect(result.body).toContain('Math');
      expect(result.body).toContain('Homework 5');
    });

    it('should include days ago in body', () => {
      // Arrange
      const alert = new Alert({
        type: AlertType.MISSING_ASSIGNMENT,
        studentId: 'student-123',
        severity: 'high',
        relatedData: {
          course: 'Science',
          assignment: 'Lab Report',
          daysAgo: 5,
          points: 50,
        },
      });

      // Act
      const result = template.generate(alert);

      // Assert
      expect(result.body).toContain('5 days overdue');
    });

    it('should use concise link-first body with dashboard CTA', () => {
      // Arrange
      const alert = new Alert({
        type: AlertType.MISSING_ASSIGNMENT,
        studentId: 'student-123',
        severity: 'high',
        relatedData: {
          course: 'Math',
          assignment: 'Homework 5',
          daysAgo: 2,
          points: 25,
        },
      });

      // Act
      const result = template.generate(alert);

      // Assert (concise body; detail in dashboard)
      expect(result.body).toMatch(/Math.*Homework 5/);
      expect(result.body).toMatch(/2 days overdue/);
    });

    it('should include action button when assignmentUrl is provided', () => {
      // Arrange
      const alert = new Alert({
        type: AlertType.MISSING_ASSIGNMENT,
        studentId: 'student-123',
        severity: 'high',
        relatedData: {
          course: 'Math',
          assignment: 'Homework 5',
          daysAgo: 2,
          points: 25,
          assignmentUrl: 'https://canvas.example.com/assignments/123',
        },
      });

      // Act
      const result = template.generate(alert);

      // Assert
      expect(result.actions).toHaveLength(1);
      expect(result.actions[0]?.label).toBe('Submit Now');
      expect(result.actions[0]?.url).toBe('https://canvas.example.com/assignments/123');
    });

    it('should not include action button when assignmentUrl is not provided', () => {
      // Arrange
      const alert = new Alert({
        type: AlertType.MISSING_ASSIGNMENT,
        studentId: 'student-123',
        severity: 'high',
        relatedData: {
          course: 'Math',
          assignment: 'Homework 5',
          daysAgo: 2,
          points: 25,
        },
      });

      // Act
      const result = template.generate(alert);

      // Assert
      expect(result.actions).toHaveLength(0);
    });

    it('should handle singular day correctly', () => {
      // Arrange
      const alert = new Alert({
        type: AlertType.MISSING_ASSIGNMENT,
        studentId: 'student-123',
        severity: 'high',
        relatedData: {
          course: 'Math',
          assignment: 'Homework 5',
          daysAgo: 1,
          points: 25,
        },
      });

      // Act
      const result = template.generate(alert);

      // Assert
      expect(result.body).toContain('1 day overdue');
    });
  });
  describe('several missing assignments from one sync', () => {
    it('writes one message that starts with the most overdue', () => {
      const relatedData = buildMissingSummaryData(
        [
          { course: 'Math', assignment: 'Homework 5', daysAgo: 1 },
          { course: 'Science', assignment: 'Lab 2', daysAgo: 6 },
        ],
        'John Doe'
      );
      const result = new MissingAssignmentTemplate().generate(
        new Alert({
          type: AlertType.MISSING_ASSIGNMENT,
          studentId: 'student-123',
          severity: 'critical',
          relatedData,
        })
      );
      expect(result.subject).toBe('2 assignments are marked missing');
      expect(result.body.split('\n').slice(0, 3)).toEqual([
        '2 assignments are marked missing. Start with the first one:',
        '• Science: "Lab 2" (6 days overdue)',
        '• Math: "Homework 5" (1 day overdue)',
      ]);
    });
  });
});
