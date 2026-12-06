/**
 * The phone's "changed in the latest sync" chip and summary line. No RN render harness: the
 * components are plain functions, called directly (repo pattern: AppErrorBoundary.test.ts).
 */

import React from 'react';

jest.mock('react-native', () => ({
  Platform: { OS: 'ios', select: (spec: { ios?: unknown }) => spec.ios },
  View: 'View',
  Text: 'Text',
  StyleSheet: { create: <T>(styles: T): T => styles },
}));

import { SyncChangeMark, SyncChangesSummary } from './SyncChangeMark';

type TestNode = React.ReactElement<{
  testID?: string;
  accessible?: boolean;
  accessibilityLabel?: string;
  children?: unknown;
}>;

function textOf(node: unknown): string {
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (React.isValidElement(node)) return textOf((node as TestNode).props.children);
  return '';
}

describe('SyncChangeMark', () => {
  it('renders nothing when the latest sync did not change the item', () => {
    expect(SyncChangeMark({ mark: undefined })).toBeNull();
    expect(SyncChangeMark({ mark: { changedSinceLastSync: false } })).toBeNull();
  });

  it('shows the word and reads one sentence to a screen reader', () => {
    const tree = SyncChangeMark({
      mark: { changedSinceLastSync: true, changeKind: 'missing' },
      testID: 'mark-x',
    }) as TestNode;
    expect(tree.props.testID).toBe('mark-x');
    expect(tree.props.accessible).toBe(true);
    expect(tree.props.accessibilityLabel).toBe('Changed in the latest sync: Now missing');
    expect(textOf(tree)).toBe('Now missing');
  });

  it('shows the arrow for a course grade that moved', () => {
    const tree = SyncChangeMark({
      mark: { changedSinceLastSync: true, changeKind: 'grade', changeDirection: 'up' },
    }) as TestNode;
    expect(textOf(tree)).toBe('Grade updated ↑');
    expect(tree.props.accessibilityLabel).toBe(
      'Changed in the latest sync: Grade updated, went up'
    );
  });
});

describe('SyncChangesSummary', () => {
  it('says how many changes the latest sync brought', () => {
    const tree = SyncChangesSummary({ count: 3, testID: 'text-sync-changes' }) as TestNode;
    expect(tree.props.testID).toBe('text-sync-changes');
    expect(textOf(tree)).toBe('3 changes since the last sync');
    expect(tree.props.accessibilityLabel).toBe('3 changes since the last sync');
    expect(textOf(SyncChangesSummary({ count: 1 }))).toBe('1 change since the last sync');
  });

  it('renders nothing for no changes or no count', () => {
    expect(SyncChangesSummary({ count: 0 })).toBeNull();
    expect(SyncChangesSummary({ count: undefined })).toBeNull();
  });
});
