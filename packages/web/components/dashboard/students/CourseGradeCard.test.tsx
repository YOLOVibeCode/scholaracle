/**
 * @jest-environment jsdom
 */
import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import { CourseGradeCard } from './CourseGradeCard';
import type { ICourseGrade } from '@/lib/api/students';

function course(overrides: Partial<ICourseGrade>): ICourseGrade {
  return {
    courseExternalId: 'c-alg',
    courseName: 'Algebra',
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

describe('CourseGradeCard', () => {
  it('shows a letter without a percent when the portal sent no number', () => {
    render(<CourseGradeCard studentId="s-1" course={course({ letterGrade: 'B+' })} />);
    const card = screen.getByTestId('course-grade-card-c-alg');
    expect(card).toHaveTextContent('B+');
    expect(card).not.toHaveTextContent('undefined');
    expect(card).not.toHaveTextContent('%');
  });

  it('shows an em dash when the course has neither a letter nor a percent', () => {
    render(<CourseGradeCard studentId="s-1" course={course({})} />);
    const card = screen.getByTestId('course-grade-card-c-alg');
    expect(card).toHaveTextContent('—');
    expect(card).not.toHaveTextContent('undefined');
  });

  it('shows letter and percent together when both exist', () => {
    render(
      <CourseGradeCard studentId="s-1" course={course({ letterGrade: 'A', officialGrade: 94 })} />
    );
    const card = screen.getByTestId('course-grade-card-c-alg');
    expect(card).toHaveTextContent('A');
    expect(card).toHaveTextContent('94%');
  });
});
