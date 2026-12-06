import { syncChangesLine, syncMarkView } from './syncChangeMark';

describe('syncMarkView', () => {
  it('is null when the latest sync did not change the item', () => {
    expect(syncMarkView(undefined)).toBeNull();
    expect(syncMarkView(null)).toBeNull();
    expect(syncMarkView({})).toBeNull();
    expect(syncMarkView({ changedSinceLastSync: false, changeKind: 'new' })).toBeNull();
  });

  it.each([
    ['new', 'New'],
    ['missing', 'Now missing'],
    ['resolved', 'No longer missing'],
    ['grade', 'Grade updated'],
    ['due', 'Due date changed'],
    ['status', 'Updated'],
  ] as const)('labels a %s change "%s" and says it for a screen reader', (changeKind, label) => {
    expect(syncMarkView({ changedSinceLastSync: true, changeKind })).toEqual({
      label,
      arrow: null,
      text: label,
      accessibilityLabel: `Changed in the latest sync: ${label}`,
    });
  });

  it('falls back to "Updated" when the server sent no kind', () => {
    expect(syncMarkView({ changedSinceLastSync: true })?.label).toBe('Updated');
  });

  it('adds an arrow and the direction when a course grade moved', () => {
    expect(
      syncMarkView({ changedSinceLastSync: true, changeKind: 'grade', changeDirection: 'up' })
    ).toEqual({
      label: 'Grade updated',
      arrow: '↑',
      text: 'Grade updated ↑',
      accessibilityLabel: 'Changed in the latest sync: Grade updated, went up',
    });
    expect(
      syncMarkView({ changedSinceLastSync: true, changeKind: 'grade', changeDirection: 'down' })
    ).toMatchObject({
      arrow: '↓',
      text: 'Grade updated ↓',
      accessibilityLabel: 'Changed in the latest sync: Grade updated, went down',
    });
  });
});

describe('syncChangesLine', () => {
  it('uses the singular for one and the plural for more', () => {
    expect(syncChangesLine(1)).toBe('1 change since the last sync');
    expect(syncChangesLine(3)).toBe('3 changes since the last sync');
  });

  it('is empty for none or no count', () => {
    expect(syncChangesLine(0)).toBe('');
    expect(syncChangesLine(undefined)).toBe('');
    expect(syncChangesLine(null)).toBe('');
  });
});
