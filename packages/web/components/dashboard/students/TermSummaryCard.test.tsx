/**
 * @jest-environment jsdom
 */
import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { TermSummaryCard } from './TermSummaryCard';
import { studentsApi } from '@/lib/api/students';

jest.mock('@/lib/api/students', () => ({
  studentsApi: { getById: jest.fn(), setTermSummary: jest.fn(), previewTermSummary: jest.fn() },
}));

const api = studentsApi as jest.Mocked<typeof studentsApi>;

describe('TermSummaryCard', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    api.getById.mockResolvedValue({ termSummary: { enabled: true, textStyle: 'movers' } } as never);
  });

  it('starts on, with the "movers" text', async () => {
    render(<TermSummaryCard studentId="s1" studentName="Casey" />);
    expect(await screen.findByTestId('term-summary-style-movers')).toBeChecked();
    expect(screen.getByTestId('term-summary-style-all')).not.toBeChecked();
  });

  it('saves the other text style', async () => {
    api.setTermSummary.mockResolvedValue({ enabled: true, textStyle: 'all' });
    render(<TermSummaryCard studentId="s1" studentName="Casey" />);
    fireEvent.click(await screen.findByTestId('term-summary-style-all'));
    await waitFor(() =>
      expect(api.setTermSummary).toHaveBeenCalledWith('s1', { textStyle: 'all' })
    );
    await waitFor(() => expect(screen.getByTestId('term-summary-style-all')).toBeChecked());
  });

  it('turns summaries off for this child', async () => {
    api.setTermSummary.mockResolvedValue({ enabled: false, textStyle: 'movers' });
    render(<TermSummaryCard studentId="s1" studentName="Casey" />);
    fireEvent.click(await screen.findByTestId('term-summary-enabled'));
    await waitFor(() => expect(api.setTermSummary).toHaveBeenCalledWith('s1', { enabled: false }));
  });

  it('previews the words, and says so when nothing is waiting', async () => {
    api.previewTermSummary.mockResolvedValueOnce([
      {
        kind: 'closed',
        text: 'Scholarmancy: Casey grades',
        emailSubject: 'Subject',
        emailBody: 'Body',
      },
    ]);
    render(<TermSummaryCard studentId="s1" studentName="Casey" />);
    fireEvent.click(await screen.findByTestId('term-summary-preview-button'));
    expect(await screen.findByTestId('term-summary-preview-message')).toHaveTextContent(
      'Scholarmancy: Casey grades'
    );
    api.previewTermSummary.mockResolvedValueOnce([]);
    fireEvent.click(screen.getByTestId('term-summary-preview-button'));
    expect(await screen.findByTestId('term-summary-preview-empty')).toBeInTheDocument();
  });
});
