/**
 * @jest-environment jsdom
 */
import '@testing-library/jest-dom';
import { render, screen, waitFor } from '@testing-library/react';
import StudentGradesPage from './page';
import { studentsApi } from '@/lib/api/students';

jest.mock('next/navigation', () => ({
  useParams: () => ({ id: 'stu-1' }),
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ replace: jest.fn(), push: jest.fn() }),
  usePathname: () => '/dashboard/students/stu-1/grades',
}));
jest.mock('@/lib/api/students', () => ({ studentsApi: { getGrades: jest.fn() } }));
jest.mock('@/components/dashboard/students/GradeSidebar', () => ({ GradeSidebar: () => null }));
jest.mock('@/components/dashboard/students/CourseSchedulePanel', () => ({
  CourseSchedulePanel: () => null,
}));
jest.mock('@/components/dashboard/students/CourseGradeSummaryCard', () => ({
  CourseGradeSummaryCard: () => null,
}));
jest.mock('@/components/dashboard/students/AssignmentDetailDrawer', () => ({
  AssignmentDetailDrawer: () => null,
}));
jest.mock('@/components/dashboard/SyncChangeMark', () => ({ SyncChangesSummary: () => null }));
jest.mock('@/components/dashboard/students/AssignmentTable', () => ({
  AssignmentTable: ({ assignments }: { assignments: { title: string }[] }) => (
    <ul>
      {assignments.map((a) => (
        <li key={a.title}>{a.title}</li>
      ))}
    </ul>
  ),
}));

const row = (title: string, fromEarlierTerm?: boolean) => ({
  externalId: title,
  title,
  status: 'graded',
  ...(fromEarlierTerm ? { fromEarlierTerm } : {}),
});

function respond(assignments: unknown[]): void {
  (studentsApi.getGrades as jest.Mock).mockResolvedValue({
    courseGrades: [{ courseExternalId: 'c1', courseName: 'Algebra', assignments }],
    studentName: 'Casey',
    overallGPA: 3,
    atRiskCourses: 0,
  });
}

describe('student grades page: last term work', () => {
  it('lists earlier-period work in its own "Last term" table, away from the current one', async () => {
    respond([row('Now Quiz'), row('Old Quiz', true)]);
    render(<StudentGradesPage />);
    const last = await screen.findByTestId('earlier-term-assignments');
    expect(last).toHaveTextContent('Algebra — Last term');
    expect(last).toHaveTextContent('Old Quiz');
    expect(last).not.toHaveTextContent('Now Quiz');
    expect(screen.getAllByText('Now Quiz')).toHaveLength(1);
  });

  it('adds no "Last term" table when nothing is from an earlier period', async () => {
    respond([row('Now Quiz')]);
    render(<StudentGradesPage />);
    await waitFor(() => expect(screen.getByText('Now Quiz')).toBeInTheDocument());
    expect(screen.queryByTestId('earlier-term-assignments')).toBeNull();
  });
});
