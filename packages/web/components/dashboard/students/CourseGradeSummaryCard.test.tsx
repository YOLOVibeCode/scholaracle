/**
 * @jest-environment jsdom
 */
import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import { CourseGradeSummaryCard } from './CourseGradeSummaryCard';
import type { ICourseGrade } from '@/lib/api/students';

jest.mock('./GradeTrendChart', () => ({
  GradeTrendChart: () => null,
}));

function course(overrides: Partial<ICourseGrade>): ICourseGrade {
  return {
    courseExternalId: 'c-hist',
    courseName: 'History',
    officialGrade: null,
    letterGrade: null,
    totalAssignments: 0,
    gradedAssignments: 0,
    missingAssignments: 0,
    lateAssignments: 0,
    totalPointsPossible: 0,
    totalPointsEarned: 0,
    recentTrend: 'stable',
    riskLevel: 'none',
    assignments: [],
    ...overrides,
  };
}

describe('CourseGradeSummaryCard', () => {
  it('agrees with the strip: letter only, never undefined%', () => {
    render(<CourseGradeSummaryCard course={course({ letterGrade: 'C+' })} studentId="s-1" />);
    const letter = screen.getByTestId('course-letter-grade');
    expect(letter).toHaveTextContent('C+');
    expect(screen.getByTestId('course-grade-summary-card')).not.toHaveTextContent('undefined');
  });

  it('shows an em dash when the course has neither a letter nor a percent', () => {
    render(<CourseGradeSummaryCard course={course({})} />);
    expect(screen.getByTestId('course-letter-grade')).toHaveTextContent('—');
    expect(screen.getByTestId('course-grade-summary-card')).not.toHaveTextContent('undefined');
  });
  it('leaves last term\'s work out of "why this grade"', () => {
    const work = (title: string, fromEarlierTerm?: boolean): ICourseGrade['assignments'][number] =>
      ({
        externalId: title,
        title,
        status: 'graded',
        pointsEarned: 1,
        pointsPossible: 10,
        ...(fromEarlierTerm ? { fromEarlierTerm } : {}),
      }) as ICourseGrade['assignments'][number];
    render(
      <CourseGradeSummaryCard
        course={course({ assignments: [work('Now Quiz'), work('Old Quiz', true)] })}
        studentId="s-1"
      />
    );
    const why = screen.getByTestId('why-this-grade');
    expect(why).toHaveTextContent('Now Quiz');
    expect(why).not.toHaveTextContent('Old Quiz');
  });
});
