/**
 * @jest-environment jsdom
 */
import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import { HouseholdActionBoards } from './HouseholdActionBoards';

jest.mock('@/components/dashboard/students/ActionBoard', () => ({
  ActionBoard: ({ studentId }: { studentId: string }) => (
    <div data-testid={`mock-action-board-${studentId}`} />
  ),
}));

describe('HouseholdActionBoards', () => {
  it('names each child instead of only the first', () => {
    render(
      <HouseholdActionBoards
        students={[
          { id: 's-emma', name: 'Emma' },
          { id: 's-liam', name: 'Liam' },
        ]}
        compact
      />
    );

    expect(screen.getByTestId('household-action-board-name-s-emma')).toHaveTextContent('Emma');
    expect(screen.getByTestId('household-action-board-name-s-liam')).toHaveTextContent('Liam');
    expect(screen.getByTestId('mock-action-board-s-emma')).toBeInTheDocument();
    expect(screen.getByTestId('mock-action-board-s-liam')).toBeInTheDocument();
  });
});
