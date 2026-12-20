import { Alert, AlertType } from '@scholaracle/contracts';
import { buildAlertSmsBody } from '../sms/alertSmsTemplates';
import { TermSummaryTemplate } from '../generators/ParentNotificationGenerator/templates';
import { composeClosedTermSummary, composeMarksSummary } from './composeTermSummary';

const classes = [
  { course: 'Algebra I (Room 204, Mrs. Smith)', percent: 88, previousPercent: 85 },
  { course: 'Biology', percent: 65, previousPercent: 77 },
  { course: 'English', percent: 92, previousPercent: 80 },
  { course: 'Art', percent: 50, isThin: true },
  { course: 'History', percent: 79 },
];

describe('closed-term summary', () => {
  it('lists movers first, biggest move first, and cleans class names', () => {
    const data = composeClosedTermSummary({
      studentName: 'Casey Example',
      termName: '2ND',
      classes,
    });
    expect(data.classes.map((c) => c.course)).toEqual([
      'Biology',
      'English',
      'Algebra I',
      'Art',
      'History',
    ]);
    expect(data.classes.filter((c) => c.isMover).map((c) => c.course)).toEqual([
      'Biology',
      'English',
    ]);
  });

  it('default text names only the movers and counts the rest', () => {
    const data = composeClosedTermSummary({
      studentName: 'Casey Example',
      termName: '2ND',
      classes,
    });
    expect(data.textStyle).toBe('movers');
    expect(data.textHeadline).toBe("Casey's 2ND grades are final");
    expect(data.textList).toBe('Biology 65% (-12), English 92% (+12); 3 others steady');
  });

  it('the "all" variant lists every class and marks a thin grade instead of a percent', () => {
    const data = composeClosedTermSummary({
      studentName: 'Casey Example',
      termName: '2ND',
      classes,
      settings: { textStyle: 'all' },
    });
    expect(data.textList).toBe(
      'Biology 65% (-12), English 92% (+12), Algebra I 88%, Art too few scores, History 79%'
    );
  });

  it('says so when nothing moved, and leaves out comparisons it has no history for', () => {
    const data = composeClosedTermSummary({
      studentName: 'Casey',
      termName: '2ND',
      classes: [{ course: 'History', percent: 79 }],
    });
    expect(data.textList).toBe('no class moved 10 points or more');
    expect(data.classes[0]).not.toHaveProperty('change');
  });

  it('fits one text segment, shortening the list rather than dropping the stop line', () => {
    const data = composeClosedTermSummary({
      studentName: 'Casey',
      termName: '2ND',
      classes: Array.from({ length: 8 }, (_, i) => ({
        course: `Class number ${i}`,
        percent: 70 + i,
      })),
      settings: { textStyle: 'all' },
    });
    const body = buildAlertSmsBody(
      { triggerType: AlertType.TERM_SUMMARY, triggerData: data, subject: 'x' },
      'https://example.test'
    );
    expect(body.length).toBeLessThanOrEqual(160);
    expect(body).toContain("Casey's 2ND grades are final");
    expect(body).toMatch(/STOP/);
  });
});

describe('semester, exam and final marks', () => {
  const data = composeMarksSummary({
    studentName: 'Casey Example',
    marks: [
      { course: 'Biology', label: 'SM1', value: '72' },
      { course: 'Biology', label: 'EX1', value: '90' },
    ],
    dashboardUrl: 'https://example.test/grades',
  });

  it('words the marks', () => {
    expect(data.textHeadline).toBe("Casey's semester 1 and exam 1 marks are posted");
    expect(data.textList).toBe('Biology 72, Biology 90');
  });

  it('builds an email with each mark in words and a link', () => {
    const alert = { relatedData: data } as unknown as Alert;
    const out = new TermSummaryTemplate().generate(alert);
    expect(out.subject).toBe("Casey's semester and exam marks are posted");
    expect(out.body).toContain('- Biology: Semester 1 72');
    expect(out.body).toContain('- Biology: Exam 1 90');
    expect(out.actions[0]?.url).toBe('https://example.test/grades');
  });
});

describe('closed-term email', () => {
  it('lists every class with last period beside it', () => {
    const alert = {
      relatedData: composeClosedTermSummary({
        studentName: 'Casey Example',
        termName: '2ND',
        classes,
      }),
    } as unknown as Alert;
    const out = new TermSummaryTemplate().generate(alert);
    expect(out.subject).toBe("Casey's 2ND grades are final");
    expect(out.body).toContain('- Biology: 65% (was 77% last period)');
    expect(out.body).toContain('- Art: 50% (too few graded scores to count on)');
    expect(out.body).toContain('- History: 79%');
  });
});
