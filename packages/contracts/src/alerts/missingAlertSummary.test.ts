import {
  buildMissingSummaryData,
  describeCourses,
  missingSummaryLines,
  readMissingSummary,
  MISSING_SUMMARY_MAX_LISTED,
} from './missingAlertSummary';

function item(n: number, course: string, daysAgo: number): Record<string, unknown> {
  return {
    fingerprint: `missing:aeries|aeries|a${n}|2026-11-0${n}`,
    title: `Worksheet ${n}`,
    assignment: `Worksheet ${n}`,
    course,
    studentName: 'Casey Example',
    daysAgo,
    dueAt: `2026-11-0${n}`,
  };
}

describe('buildMissingSummaryData', () => {
  it('keeps a single missing assignment exactly as before', () => {
    const one = item(1, 'Algebra', 3);
    expect(buildMissingSummaryData([one], 'Casey Example')).toEqual(one);
  });

  it('turns several into one summary, most overdue first', () => {
    const data = buildMissingSummaryData(
      [item(1, 'Algebra', 1), item(2, 'Biology', 9), item(3, 'Algebra', 4)],
      'Casey Example'
    );
    expect(data).toMatchObject({
      studentName: 'Casey Example',
      title: '3 missing assignments',
      assignment: '3 missing assignments',
      course: 'Biology and Algebra',
      daysAgo: 9,
      missingCount: 3,
    });
    const titles = (data['missingItems'] as { title: string }[]).map((i) => i.title);
    expect(titles).toEqual(['Worksheet 2', 'Worksheet 3', 'Worksheet 1']);
    expect(String(data['fingerprint'])).toMatch(/^missing-summary:/);
  });

  it('refuses an empty list', () => {
    expect(() => buildMissingSummaryData([], 'Casey Example')).toThrow();
  });

  it('keeps the count of every item even when the list is cut', () => {
    const many = Array.from({ length: 40 }, (_, i) => item((i % 9) + 1, `Class ${i}`, i));
    const data = buildMissingSummaryData(many, 'Casey Example');
    expect(data['missingCount']).toBe(40);
    expect((data['missingItems'] as unknown[]).length).toBeLessThanOrEqual(25);
  });
});

describe('describeCourses', () => {
  it('names one, two, or two and a count', () => {
    expect(describeCourses([])).toBe('a course');
    expect(describeCourses(['Art'])).toBe('Art');
    expect(describeCourses(['Art', 'Band'])).toBe('Art and Band');
    expect(describeCourses(['Art', 'Band', 'Chem'])).toBe('Art, Band and 1 more class');
    expect(describeCourses(['Art', 'Band', 'Chem', 'Drama'])).toBe('Art, Band and 2 more classes');
  });
});

describe('readMissingSummary and missingSummaryLines', () => {
  it('reads nothing from a single-assignment message', () => {
    expect(readMissingSummary(item(1, 'Algebra', 2))).toBeNull();
    expect(readMissingSummary(undefined)).toBeNull();
  });

  it('lists at most the cap and counts the rest', () => {
    const many = Array.from({ length: 14 }, (_, i) => item((i % 9) + 1, 'Algebra', i));
    const summary = readMissingSummary(buildMissingSummaryData(many, 'Casey Example'));
    expect(summary?.count).toBe(14);
    const lines = missingSummaryLines(summary!);
    expect(lines).toHaveLength(MISSING_SUMMARY_MAX_LISTED + 1);
    expect(lines[0]).toBe('• Algebra: "Worksheet 5" (13 days overdue)');
    expect(lines.at(-1)).toBe('…and 4 more.');
  });

  it('says nothing about overdue days for work due today', () => {
    const summary = readMissingSummary(
      buildMissingSummaryData([item(1, 'Art', 0), item(2, 'Art', 1)], 'Casey Example')
    );
    expect(missingSummaryLines(summary!)).toEqual([
      '• Art: "Worksheet 2" (1 day overdue)',
      '• Art: "Worksheet 1"',
    ]);
  });
});
