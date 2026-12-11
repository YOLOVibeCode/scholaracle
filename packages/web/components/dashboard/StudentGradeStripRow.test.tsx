/**
 * @jest-environment jsdom
 */
import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import { StudentGradeStripRow } from './StudentGradeStripRow';
import type { ICourseGrade, IStudent, IStudentGradesResponse } from '@/lib/api/students';

const base: IStudent = {
  id: 's-amy',
  userId: 'u-owner',
  name: 'Amy',
  grade: '10',
  peopleCount: 1,
  access: 'owner',
};

function course(overrides: Partial<ICourseGrade>): ICourseGrade {
  return {
    courseExternalId: 'c-bio',
    courseName: 'Biology',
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

function grades(courses: readonly ICourseGrade[]): IStudentGradesResponse {
  return {
    studentId: base.id,
    studentName: base.name,
    overallGPA: 0,
    courseGrades: courses,
    atRiskCourses: 0,
  };
}

describe('StudentGradeStripRow sharing badge', () => {
  it('shows "Shared with you · by <inviter>" from the list item itself', () => {
    render(
      <StudentGradeStripRow
        student={{
          ...base,
          access: 'member',
          peopleCount: 3,
          invitedBy: { userId: 'u-owner', name: 'Raymond' },
        }}
        grades={null}
      />
    );
    expect(screen.getByTestId('shared-with-you')).toHaveTextContent('Shared with you · by Raymond');
  });

  it('still shows the badge without an inviter name, and never for the owner', () => {
    const { rerender } = render(
      <StudentGradeStripRow
        student={{ ...base, access: 'admin', peopleCount: 2, invitedBy: { userId: 'u-owner' } }}
        grades={null}
      />
    );
    expect(screen.getByTestId('shared-with-you')).toHaveTextContent(/^Shared with you$/);

    rerender(<StudentGradeStripRow student={{ ...base, access: 'owner' }} grades={null} />);
    expect(screen.queryByTestId('shared-with-you')).not.toBeInTheDocument();
  });
});

describe('StudentGradeStripRow missing percents', () => {
  it('shows the letter and never prints undefined% when the portal sent no number', () => {
    render(
      <StudentGradeStripRow
        student={base}
        grades={grades([course({ letterGrade: 'A-', officialGrade: null })])}
      />
    );
    const cell = screen.getByTestId('strip-row-grade-c-bio');
    expect(cell).toHaveTextContent('A-');
    expect(cell).not.toHaveTextContent('undefined');
    expect(cell).not.toHaveTextContent('%');
  });

  it('shows an em dash when the course has neither a letter nor a percent', () => {
    render(
      <StudentGradeStripRow
        student={base}
        grades={grades([course({ letterGrade: null, officialGrade: null })])}
      />
    );
    const cell = screen.getByTestId('strip-row-grade-c-bio');
    expect(cell).toHaveTextContent('—');
    expect(cell).not.toHaveTextContent('undefined');
    expect(cell).not.toHaveTextContent('%');
  });
});

describe('StudentGradeStripRow latest-sync marks', () => {
  it('marks only the course the latest sync changed and keeps the course order', () => {
    render(
      <StudentGradeStripRow
        student={base}
        grades={grades([
          course({ courseExternalId: 'c-bio', courseName: 'Biology', letterGrade: 'B' }),
          course({
            courseExternalId: 'c-art',
            courseName: 'Art',
            letterGrade: 'A',
            changedSinceLastSync: true,
            changeKind: 'grade',
            changeDirection: 'up',
          }),
        ])}
      />
    );
    const mark = screen.getByTestId('strip-row-sync-change-c-art');
    expect(mark).toHaveTextContent('↑');
    expect(mark).toHaveTextContent('Changed in the latest sync: Grade updated, went up');
    expect(screen.queryByTestId('strip-row-sync-change-c-bio')).toBeNull();
    const order = screen
      .getAllByTestId(/^strip-row-grade-/)
      .map((el) => el.getAttribute('data-testid'));
    expect(order).toEqual(['strip-row-grade-c-bio', 'strip-row-grade-c-art']);
  });
});
