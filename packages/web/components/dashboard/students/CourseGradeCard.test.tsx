/**
 * @jest-environment jsdom
 */
import '@testing-library/jest-dom';
import { render, screen, within } from '@testing-library/react';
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

  it('marks a grade the latest sync moved, with an arrow and words for a screen reader', () => {
    render(
      <CourseGradeCard
        studentId="s-1"
        course={course({
          letterGrade: 'B',
          officialGrade: 84,
          riskLevel: 'medium',
          changedSinceLastSync: true,
          changeKind: 'grade',
          changeDirection: 'down',
        })}
      />
    );
    const card = screen.getByTestId('course-grade-card-c-alg');
    const mark = within(card).getByTestId('course-grade-card-sync-change');
    expect(mark).toHaveTextContent('Grade updated ↓');
    expect(
      within(mark).getByText('Changed in the latest sync: Grade updated, went down')
    ).toBeInTheDocument();
    // The grade and the risk badge are still the main things on the card.
    expect(card).toHaveTextContent('84%');
    expect(within(card).getByText('At risk')).toBeInTheDocument();
  });

  it('marks a course that is new in the latest sync', () => {
    render(
      <CourseGradeCard
        studentId="s-1"
        course={course({ letterGrade: 'A', changedSinceLastSync: true, changeKind: 'new' })}
      />
    );
    expect(screen.getByTestId('course-grade-card-sync-change')).toHaveTextContent('New');
  });

  it('shows no mark when the latest sync did not change the course', () => {
    render(
      <CourseGradeCard
        studentId="s-1"
        course={course({ letterGrade: 'A', changedSinceLastSync: false })}
      />
    );
    expect(screen.queryByTestId('course-grade-card-sync-change')).toBeNull();
  });

  it('lists the grade each closed grading period ended with, below the running one', () => {
    render(
      <CourseGradeCard
        studentId="s-1"
        course={course({
          officialGrade: 100,
          termGrades: [
            { termName: '3RD', percentGrade: 100, asOfDate: '2027-01-08' },
            { termName: '2ND', percentGrade: 65.4, asOfDate: '2026-12-18' },
          ],
        })}
      />
    );
    expect(screen.getByTestId('course-grade-earlier-terms')).toHaveTextContent('Earlier: 2ND 65%');
  });

  it('says nothing about earlier periods when there is only one', () => {
    render(
      <CourseGradeCard
        studentId="s-1"
        course={course({
          termGrades: [{ termName: '2ND', percentGrade: 65, asOfDate: '2026-12-18' }],
        })}
      />
    );
    expect(screen.queryByTestId('course-grade-earlier-terms')).toBeNull();
  });
  it('shows the semester, exam and final marks in words', () => {
    render(
      <CourseGradeCard
        studentId="s-1"
        course={course({
          periodGrades: [
            { label: 'SM1', value: '72' },
            { label: 'EX1', value: '90' },
            { label: 'FIN', value: '75' },
          ],
        })}
      />
    );
    expect(screen.getByTestId('course-grade-period-grades')).toHaveTextContent(
      'Semester 1 72 · Exam 1 90 · Final 75'
    );
  });

  it('shows nothing when the school has posted no such marks', () => {
    render(<CourseGradeCard studentId="s-1" course={course({})} />);
    expect(screen.queryByTestId('course-grade-period-grades')).toBeNull();
  });
});
