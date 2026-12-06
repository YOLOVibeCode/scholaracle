/**
 * A course's assignment table on the grades page: a chip beside each assignment the latest
 * sync changed, rows left in the order they came.
 *
 * @jest-environment jsdom
 */
import '@testing-library/jest-dom';
import { render, screen, within } from '@testing-library/react';
import { AssignmentTable } from './AssignmentTable';
import type { ICourseAssignment } from '@/lib/api/students';

function assignment(
  externalId: string,
  title: string,
  extra: Partial<ICourseAssignment> = {}
): ICourseAssignment {
  return { externalId, title, status: 'graded', isOverdue: false, ...extra };
}

const ROWS: readonly ICourseAssignment[] = [
  assignment('a-1', 'Unit 1 test', { status: 'missing', isOverdue: true }),
  assignment('a-2', 'Homework 4', {
    pointsPossible: 10,
    pointsEarned: 9,
    changedSinceLastSync: true,
    changeKind: 'grade',
  }),
  assignment('a-3', 'Homework 5', {
    status: 'submitted',
    changedSinceLastSync: true,
    changeKind: 'resolved',
  }),
];

describe('AssignmentTable latest-sync marks', () => {
  it('marks the changed assignments only, with words for a screen reader', () => {
    render(<AssignmentTable assignments={ROWS} courseName="Geometry" />);

    expect(screen.getByTestId('assignment-sync-change-a-2')).toHaveTextContent('Grade updated');
    expect(
      within(screen.getByTestId('assignment-sync-change-a-3')).getByText(
        'Changed in the latest sync: No longer missing'
      )
    ).toBeInTheDocument();
    expect(screen.queryByTestId('assignment-sync-change-a-1')).toBeNull();
  });

  it('keeps the rows in the order they came', () => {
    render(<AssignmentTable assignments={ROWS} courseName="Geometry" />);
    const titles = screen
      .getAllByText(/^(Unit 1 test|Homework 4|Homework 5)$/)
      .map((el) => el.textContent);
    expect(titles).toEqual(['Unit 1 test', 'Homework 4', 'Homework 5']);
  });
});
