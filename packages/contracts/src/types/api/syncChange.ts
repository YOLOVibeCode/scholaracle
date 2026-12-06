/**
 * "Changed in the latest sync" marks.
 *
 * Ingest records on an `slc_assignments` / `slc_grade_snapshots` row when a sync changed
 * something a parent cares about (`changedAt`, `changeKind`, `changedRunId`). A re-observation
 * that changes nothing leaves them alone. The read side says an item is changed since the last
 * sync when the run that changed it is the most recent committed run of its source, so the
 * mark shows until that source syncs again.
 *
 * The mark is secondary: lists keep their importance order (missing / needs attention first).
 */

/** What changed about an item in the sync that changed it. */
export const SYNC_CHANGE_KINDS = ['new', 'status', 'grade', 'due', 'missing', 'resolved'] as const;

export type SyncChangeKind = (typeof SYNC_CHANGE_KINDS)[number];

/** Which way a course grade moved. */
export type GradeChangeDirection = 'up' | 'down';

/** Fields an item carries when the API reports the latest-sync mark. */
export interface ISyncChangeMark {
  /**
   * True when the most recent committed sync of this item's source changed it (always set by
   * the server; optional only so older payloads and fixtures still type-check).
   */
  readonly changedSinceLastSync?: boolean;
  /** Set with `changedSinceLastSync: true`. */
  readonly changeKind?: SyncChangeKind;
}

/** A course grade's mark: kind is 'new' or 'grade', and a grade change has a direction. */
export interface ICourseGradeChangeMark extends ISyncChangeMark {
  /** Set when `changeKind` is 'grade' and the move has a direction. */
  readonly changeDirection?: GradeChangeDirection;
}

export function isSyncChangeKind(value: unknown): value is SyncChangeKind {
  return typeof value === 'string' && (SYNC_CHANGE_KINDS as readonly string[]).includes(value);
}

/** Short words for a mark, the same on every surface (chip text and its accessible label). */
export function syncChangeLabel(kind: SyncChangeKind | undefined): string {
  switch (kind) {
    case 'new':
      return 'New';
    case 'missing':
      return 'Now missing';
    case 'resolved':
      return 'No longer missing';
    case 'grade':
      return 'Grade updated';
    case 'due':
      return 'Due date changed';
    case 'status':
    default:
      return 'Updated';
  }
}

/** "1 change since the last sync" / "3 changes since the last sync"; empty for none. */
export function syncChangesSummary(count: number): string {
  if (!Number.isFinite(count) || count <= 0) return '';
  return `${count} ${count === 1 ? 'change' : 'changes'} since the last sync`;
}
