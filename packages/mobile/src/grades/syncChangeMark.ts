/**
 * "Changed in the latest sync" marks for the phone app (contracts `syncChange.ts`).
 *
 * UI-free so it runs under the node-env jest harness. The mark is secondary: lists keep their
 * importance order (missing first); a changed row only carries a small dot and a word.
 */

import {
  syncChangeLabel,
  syncChangesSummary,
  type ICourseGradeChangeMark,
} from '@scholaracle/contracts';

export interface ISyncMarkView {
  /** Short words from the contract: "New", "Now missing", "Grade updated"… */
  readonly label: string;
  /** '↑' / '↓' when a course grade moved; null otherwise. */
  readonly arrow: '↑' | '↓' | null;
  /** The chip's text: the label, with the arrow after it when there is one. */
  readonly text: string;
  /** What VoiceOver / TalkBack reads: "Changed in the latest sync: Grade updated, went up". */
  readonly accessibilityLabel: string;
}

/** The mark to show for an item, or null when the latest sync did not change it. */
export function syncMarkView(
  mark: ICourseGradeChangeMark | null | undefined
): ISyncMarkView | null {
  if (mark?.changedSinceLastSync !== true) return null;
  const label = syncChangeLabel(mark.changeKind);
  const arrow = mark.changeDirection === 'up' ? '↑' : mark.changeDirection === 'down' ? '↓' : null;
  const direction = arrow === '↑' ? ', went up' : arrow === '↓' ? ', went down' : '';
  return {
    label,
    arrow,
    text: arrow ? `${label} ${arrow}` : label,
    accessibilityLabel: `Changed in the latest sync: ${label}${direction}`,
  };
}

/** "3 changes since the last sync" for the child's screen; '' for none or no count. */
export function syncChangesLine(count: number | null | undefined): string {
  return syncChangesSummary(count ?? 0);
}
