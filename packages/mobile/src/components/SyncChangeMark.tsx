/**
 * A small blue dot and a word on a row the latest sync changed ("New", "Grade updated ↑").
 *
 * Secondary by design: it sits under the row's title and never moves the row. Screen readers
 * hear one sentence ("Changed in the latest sync: Now missing") instead of the dot and word.
 */

import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { ICourseGradeChangeMark } from '@scholaracle/contracts';
import { syncChangesLine, syncMarkView } from '../grades/syncChangeMark';

const MARK_BLUE = '#4361ee';

interface ISyncChangeMarkProps {
  /** An item's mark fields. Renders nothing unless `changedSinceLastSync` is true. */
  readonly mark: ICourseGradeChangeMark | null | undefined;
  readonly testID?: string;
}

export function SyncChangeMark({ mark, testID }: ISyncChangeMarkProps): React.ReactElement | null {
  const view = syncMarkView(mark);
  if (view === null) return null;
  return (
    <View
      style={styles.chip}
      accessible
      accessibilityRole="text"
      accessibilityLabel={view.accessibilityLabel}
      testID={testID}
    >
      <View style={styles.dot} />
      <Text style={styles.label}>{view.text}</Text>
    </View>
  );
}

interface ISyncChangesSummaryProps {
  /** The response's top-level `changesSinceLastSync`. Nothing renders for 0 or absent. */
  readonly count: number | null | undefined;
  readonly testID?: string;
}

/** One quiet line for the child: "3 changes since the last sync". */
export function SyncChangesSummary({
  count,
  testID,
}: ISyncChangesSummaryProps): React.ReactElement | null {
  const line = syncChangesLine(count);
  if (line === '') return null;
  return (
    <View style={styles.summary} accessible accessibilityLabel={line} testID={testID}>
      <View style={styles.dot} />
      <Text style={styles.summaryText}>{line}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 4,
    marginTop: 4,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 999,
    backgroundColor: '#eef1fd',
  },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: MARK_BLUE },
  label: { fontSize: 11, fontWeight: '600', color: MARK_BLUE },
  summary: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginHorizontal: 16,
    marginTop: 8,
  },
  summaryText: { fontSize: 13, color: '#6c757d' },
});
