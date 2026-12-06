import {
  syncChangeLabel,
  syncChangesSummary,
  type ICourseGradeChangeMark,
} from '@scholaracle/contracts';
import { cn } from '@/lib/utils';

/**
 * "Changed in the latest sync" marks (contracts `syncChange.ts`).
 *
 * The mark is secondary: it sits beside an item and never moves it. Lists keep their
 * importance order (missing / needs attention first); the status badge stays the loud part.
 */

export interface SyncChangeMarkProps {
  /** An item's mark fields. Renders nothing unless `changedSinceLastSync` is true. */
  readonly mark?: ICourseGradeChangeMark | null;
  /**
   * `chip`: dot and the short label ("New", "Grade updated ↑").
   * `compact`: only the dot, or the arrow for a grade that moved; for tight spots.
   */
  readonly variant?: 'chip' | 'compact';
  readonly className?: string;
  readonly 'data-testid'?: string;
}

/** "Changed in the latest sync: Grade updated, went up" — what a screen reader hears. */
export function syncChangeAccessibleText(mark: ICourseGradeChangeMark): string {
  const label = syncChangeLabel(mark.changeKind);
  const direction =
    mark.changeDirection === 'up'
      ? ', went up'
      : mark.changeDirection === 'down'
        ? ', went down'
        : '';
  return `Changed in the latest sync: ${label}${direction}`;
}

function arrowFor(mark: ICourseGradeChangeMark): string | null {
  if (mark.changeDirection === 'up') return '↑';
  if (mark.changeDirection === 'down') return '↓';
  return null;
}

function Dot() {
  return (
    <span
      aria-hidden="true"
      className="inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-sky-500 dark:bg-sky-400"
      data-testid="sync-change-dot"
    />
  );
}

/** A small blue dot (and label) on an item the latest sync changed. */
export function SyncChangeMark({
  mark,
  variant = 'chip',
  className,
  'data-testid': testId = 'sync-change-mark',
}: SyncChangeMarkProps) {
  if (!mark?.changedSinceLastSync) return null;
  const label = syncChangeLabel(mark.changeKind);
  const accessible = syncChangeAccessibleText(mark);
  const arrow = arrowFor(mark);

  if (variant === 'compact') {
    return (
      <span
        className={cn(
          'inline-flex shrink-0 items-center text-xs font-semibold leading-none text-sky-700 dark:text-sky-300',
          className
        )}
        title={accessible}
        data-testid={testId}
        data-change-kind={mark.changeKind}
      >
        {arrow ? <span aria-hidden="true">{arrow}</span> : <Dot />}
        <span className="sr-only">{accessible}</span>
      </span>
    );
  }

  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1 rounded-full bg-sky-50 px-1.5 py-0.5 text-[11px] font-medium leading-none text-sky-700 dark:bg-sky-900/30 dark:text-sky-200',
        className
      )}
      title={accessible}
      data-testid={testId}
      data-change-kind={mark.changeKind}
    >
      <Dot />
      <span aria-hidden="true">
        {label}
        {arrow ? ` ${arrow}` : ''}
      </span>
      <span className="sr-only">{accessible}</span>
    </span>
  );
}

export interface SyncChangesSummaryProps {
  /** The response's top-level `changesSinceLastSync`. Nothing renders for 0 or absent. */
  readonly count?: number | null;
  readonly className?: string;
  readonly 'data-testid'?: string;
}

/** One quiet line per child: "3 changes since the last sync". */
export function SyncChangesSummary({
  count,
  className,
  'data-testid': testId = 'sync-changes-summary',
}: SyncChangesSummaryProps) {
  const text = syncChangesSummary(count ?? 0);
  if (text === '') return null;
  return (
    <p
      className={cn('flex items-center gap-1.5 text-xs text-muted-foreground', className)}
      data-testid={testId}
    >
      <Dot />
      {text}
    </p>
  );
}
