/**
 * @jest-environment jsdom
 */
import { render, screen, waitFor } from '@testing-library/react';
import { StudentSchoolMessagesTab } from './StudentSchoolMessagesTab';
import { studentsApi } from '@/lib/api/students';

jest.mock('@/lib/api/students');

const getSchoolMessages = studentsApi.getSchoolMessages as jest.Mock;

describe('StudentSchoolMessagesTab', () => {
  it('lists school posts for the child', async () => {
    getSchoolMessages.mockResolvedValue({
      studentId: 'stu-1',
      messages: [
        {
          id: 'ps-post-1',
          subject: 'Picture day',
          body: 'Wear your shirt.',
          senderName: 'Office',
          sentAt: '2026-11-20T15:00:00.000Z',
          attachments: [{ name: 'picture-day.pdf' }],
        },
      ],
    });
    render(<StudentSchoolMessagesTab studentId="stu-1" />);
    await waitFor(() => {
      expect(screen.getByTestId('school-messages-list')).toBeTruthy();
    });
    expect(screen.getByText('Picture day')).toBeTruthy();
    expect(screen.getByText('picture-day.pdf')).toBeTruthy();
    expect(screen.queryByText('Band concert')).toBeNull();
  });
});
