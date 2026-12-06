/**
 * The "changed in the latest sync" mark and the per-child summary line.
 *
 * The owner's words: after a sync, mark what changed with a small symbol, but still show the
 * more important thing. So the mark is quiet, has words for a screen reader, and shows only
 * when the server says the latest sync changed the item.
 *
 * @jest-environment jsdom
 */
import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import { SyncChangeMark, SyncChangesSummary, syncChangeAccessibleText } from './SyncChangeMark';

describe('SyncChangeMark', () => {
  it('renders nothing when the latest sync did not change the item', () => {
    const { container } = render(
      <>
        <SyncChangeMark mark={{ changedSinceLastSync: false }} />
        <SyncChangeMark mark={{}} />
        <SyncChangeMark mark={undefined} />
        <SyncChangeMark mark={null} variant="compact" />
      </>
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('shows a dot and the short label, with a sentence for screen readers', () => {
    render(<SyncChangeMark mark={{ changedSinceLastSync: true, changeKind: 'new' }} />);
    const mark = screen.getByTestId('sync-change-mark');
    expect(mark).toHaveTextContent('New');
    expect(mark).toHaveAttribute('data-change-kind', 'new');
    expect(mark).toHaveAttribute('title', 'Changed in the latest sync: New');
    expect(screen.getByText('Changed in the latest sync: New')).toHaveClass('sr-only');
    // The symbol and the visible word are decoration; the sentence is what is read.
    expect(screen.getByTestId('sync-change-dot')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByText('New')).toHaveAttribute('aria-hidden', 'true');
  });

  it.each([
    ['missing', 'Now missing'],
    ['resolved', 'No longer missing'],
    ['grade', 'Grade updated'],
    ['due', 'Due date changed'],
    ['status', 'Updated'],
  ] as const)('labels a %s change "%s"', (changeKind, label) => {
    render(<SyncChangeMark mark={{ changedSinceLastSync: true, changeKind }} />);
    expect(screen.getByText(`Changed in the latest sync: ${label}`)).toBeInTheDocument();
  });

  it('says "Updated" when the server sent no kind', () => {
    render(<SyncChangeMark mark={{ changedSinceLastSync: true }} />);
    expect(screen.getByText('Changed in the latest sync: Updated')).toBeInTheDocument();
  });

  it('adds an arrow for a course grade that moved, and says which way', () => {
    render(
      <SyncChangeMark
        mark={{ changedSinceLastSync: true, changeKind: 'grade', changeDirection: 'down' }}
      />
    );
    const mark = screen.getByTestId('sync-change-mark');
    expect(mark).toHaveTextContent('Grade updated ↓');
    expect(
      screen.getByText('Changed in the latest sync: Grade updated, went down')
    ).toBeInTheDocument();
  });

  it('compact: only the arrow for a moved grade, the dot otherwise; never the word', () => {
    const { rerender } = render(
      <SyncChangeMark
        variant="compact"
        mark={{ changedSinceLastSync: true, changeKind: 'grade', changeDirection: 'up' }}
      />
    );
    expect(screen.getByText('↑')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.queryByTestId('sync-change-dot')).toBeNull();
    expect(screen.getByText('Changed in the latest sync: Grade updated, went up')).toHaveClass(
      'sr-only'
    );

    rerender(
      <SyncChangeMark variant="compact" mark={{ changedSinceLastSync: true, changeKind: 'new' }} />
    );
    expect(screen.getByTestId('sync-change-dot')).toBeInTheDocument();
    expect(screen.queryByText('New')).toBeNull();
    expect(screen.getByText('Changed in the latest sync: New')).toBeInTheDocument();
  });

  it('builds the accessible sentence from the contract label', () => {
    expect(syncChangeAccessibleText({ changedSinceLastSync: true, changeKind: 'due' })).toBe(
      'Changed in the latest sync: Due date changed'
    );
    expect(
      syncChangeAccessibleText({
        changedSinceLastSync: true,
        changeKind: 'grade',
        changeDirection: 'up',
      })
    ).toBe('Changed in the latest sync: Grade updated, went up');
  });
});

describe('SyncChangesSummary', () => {
  it('says "1 change since the last sync" for one', () => {
    render(<SyncChangesSummary count={1} />);
    expect(screen.getByTestId('sync-changes-summary')).toHaveTextContent(
      /^1 change since the last sync$/
    );
  });

  it('says "3 changes since the last sync" for three', () => {
    render(<SyncChangesSummary count={3} />);
    expect(screen.getByTestId('sync-changes-summary')).toHaveTextContent(
      /^3 changes since the last sync$/
    );
  });

  it.each([0, undefined, null, -2])('renders nothing for %p', (count) => {
    const { container } = render(<SyncChangesSummary count={count} />);
    expect(container).toBeEmptyDOMElement();
  });
});
