/**
 * The Courses page panel: each course link has its own aria-label, so the latest-sync mark's
 * words have to be in that label too (an aria-label replaces the text inside the link).
 *
 * @jest-environment jsdom
 */
import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import { StudentGradePanel } from './StudentGradePanel';
import type { ICourseGrade, IStudent } from '@/lib/api/students';

const STUDENT: IStudent = {
  id: 's-casey',
  userId: 'u-owner',
  name: 'Casey Example',
  grade: '9',
  peopleCount: 1,
  access: 'owner',
};

function course(id: string, name: string, extra: Partial<ICourseGrade> = {}): ICourseGrade {
  return {
    courseExternalId: id,
    courseName: name,
    officialGrade: 82,
    letterGrade: 'B-',
    totalAssignments: 0,
    gradedAssignments: 0,
    missingAssignments: 0,
    lateAssignments: 0,
    totalPointsPossible: 0,
    totalPointsEarned: 0,
    recentTrend: 'stable',
    riskLevel: 'none',
    assignments: [],
    ...extra,
  };
}

describe('StudentGradePanel latest-sync marks', () => {
  it('puts the mark in the course link label and shows the arrow, only where it changed', () => {
    render(
      <StudentGradePanel
        student={STUDENT}
        grades={{
          studentId: STUDENT.id,
          studentName: STUDENT.name,
          overallGPA: 3,
          atRiskCourses: 0,
          courseGrades: [
            course('c-bio', 'Biology'),
            course('c-mus', 'Music', {
              changedSinceLastSync: true,
              changeKind: 'grade',
              changeDirection: 'down',
            }),
          ],
        }}
      />
    );

    const music = screen.getByTestId('grade-bar-c-mus');
    expect(music.getAttribute('aria-label')).toContain(
      'Changed in the latest sync: Grade updated, went down'
    );
    expect(screen.getByTestId('grade-bar-sync-change-c-mus')).toHaveTextContent('↓');

    const biology = screen.getByTestId('grade-bar-c-bio');
    expect(biology.getAttribute('aria-label')).not.toContain('latest sync');
    expect(screen.queryByTestId('grade-bar-sync-change-c-bio')).toBeNull();
  });
});
