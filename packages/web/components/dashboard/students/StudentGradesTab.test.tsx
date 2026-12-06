/**
 * The child's Grades tab: one line saying what the latest sync changed, a mark on each course
 * it changed, and the courses in the order the server sent them.
 *
 * @jest-environment jsdom
 */
import '@testing-library/jest-dom';
import { render, screen, within } from '@testing-library/react';
import { StudentGradesTab } from './StudentGradesTab';
import { studentsApi, type ICourseGrade, type IStudentGradesResponse } from '@/lib/api/students';

jest.mock('@/lib/api/students', () => ({
  studentsApi: { getGrades: jest.fn() },
}));

const mockGetGrades = studentsApi.getGrades as jest.Mock;

function course(id: string, name: string, extra: Partial<ICourseGrade> = {}): ICourseGrade {
  return {
    courseExternalId: id,
    courseName: name,
    officialGrade: 90,
    letterGrade: 'A-',
    totalAssignments: 4,
    gradedAssignments: 4,
    missingAssignments: 0,
    lateAssignments: 0,
    totalPointsPossible: 100,
    totalPointsEarned: 90,
    recentTrend: 'stable',
    riskLevel: 'none',
    assignments: [],
    ...extra,
  };
}

function response(changesSinceLastSync?: number): IStudentGradesResponse {
  return {
    studentId: 's-casey',
    studentName: 'Casey Example',
    overallGPA: 3.4,
    atRiskCourses: 1,
    courseGrades: [
      course('c-chem', 'Chemistry', { riskLevel: 'high', officialGrade: 61, letterGrade: 'D-' }),
      course('c-hist', 'History', {
        changedSinceLastSync: true,
        changeKind: 'grade',
        changeDirection: 'up',
      }),
      course('c-span', 'Spanish', { changedSinceLastSync: true, changeKind: 'new' }),
    ],
    ...(changesSinceLastSync === undefined ? {} : { changesSinceLastSync }),
  };
}

describe('StudentGradesTab latest-sync marks', () => {
  beforeEach(() => mockGetGrades.mockReset());

  it('says how many changes the latest sync brought', async () => {
    mockGetGrades.mockResolvedValue(response(3));
    render(<StudentGradesTab studentId="s-casey" />);
    expect(await screen.findByTestId('grades-changes-summary')).toHaveTextContent(
      '3 changes since the last sync'
    );
  });

  it('has no summary line when nothing changed', async () => {
    mockGetGrades.mockResolvedValue(response(0));
    render(<StudentGradesTab studentId="s-casey" />);
    await screen.findByTestId('grades-tab');
    expect(screen.queryByTestId('grades-changes-summary')).toBeNull();
  });

  it('marks the changed courses and keeps the at-risk course first', async () => {
    mockGetGrades.mockResolvedValue(response(2));
    render(<StudentGradesTab studentId="s-casey" />);
    const grid = await screen.findByTestId('grades-course-grid');

    const order = within(grid)
      .getAllByTestId(/^course-grade-card-c-/)
      .map((el) => el.getAttribute('data-testid'));
    expect(order).toEqual([
      'course-grade-card-c-chem',
      'course-grade-card-c-hist',
      'course-grade-card-c-span',
    ]);

    const chem = screen.getByTestId('course-grade-card-c-chem');
    expect(within(chem).queryByTestId('course-grade-card-sync-change')).toBeNull();
    expect(within(chem).getByText('At risk')).toBeInTheDocument();

    const hist = screen.getByTestId('course-grade-card-c-hist');
    expect(within(hist).getByTestId('course-grade-card-sync-change')).toHaveTextContent(
      'Grade updated ↑'
    );
    const span = screen.getByTestId('course-grade-card-c-span');
    expect(within(span).getByText('Changed in the latest sync: New')).toBeInTheDocument();
  });
});
