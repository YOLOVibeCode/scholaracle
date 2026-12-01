'use client';

import { ActionBoard } from '@/components/dashboard/students/ActionBoard';

export interface HouseholdActionBoardsStudent {
  readonly id: string;
  readonly name: string;
}

export interface HouseholdActionBoardsProps {
  readonly students: readonly HouseholdActionBoardsStudent[];
  readonly compact?: boolean;
}

/**
 * One action board per child. The household "what is owed" list must name the
 * student on each row — never only students[0].
 */
export function HouseholdActionBoards({ students, compact = false }: HouseholdActionBoardsProps) {
  if (students.length === 0) {
    return null;
  }

  return (
    <div className="space-y-6" data-testid="household-action-boards">
      {students.map((student) => (
        <section
          key={student.id}
          data-testid={`household-action-board-${student.id}`}
          aria-label={`${student.name} action board`}
        >
          <h3
            className="mb-2 text-sm font-medium"
            data-testid={`household-action-board-name-${student.id}`}
          >
            {student.name}
          </h3>
          <ActionBoard studentId={student.id} compact={compact} />
        </section>
      ))}
    </div>
  );
}
