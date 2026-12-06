/**
 * "Recent messages about <child> sent to you" on the child's Alerts tab: the latest five, each
 * opening the message, and "See all" opening Messages narrowed to the child.
 *
 * @jest-environment jsdom
 */
import '@testing-library/jest-dom';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { IMessageSummary } from '@scholaracle/contracts';
import { RecentMessagesCard } from './RecentMessagesCard';
import { messagesApi } from '@/lib/api/messages';

jest.mock('next/link', () => {
  return function MockLink({
    href,
    children,
    ...rest
  }: {
    href: string;
    children: React.ReactNode;
    [k: string]: unknown;
  }) {
    return (
      <a href={href} {...rest}>
        {children}
      </a>
    );
  };
});
jest.mock('@/lib/api/messages', () => ({
  messagesApi: { list: jest.fn(), get: jest.fn() },
}));

const listMock = messagesApi.list as jest.MockedFunction<typeof messagesApi.list>;

const MAYA = '65b000000000000000000001';

const RECENT: IMessageSummary[] = [
  {
    id: 'm1',
    channel: 'sms',
    kind: 'missing_summary',
    preview: 'Scholarmancy: Maya has 3 missing assignments',
    students: [{ id: MAYA, firstName: 'Maya' }],
    status: 'delivered',
    createdAt: '2026-12-04T15:00:00.000Z',
    sentAt: '2026-12-04T15:00:00.000Z',
  },
  {
    id: 'm2',
    channel: 'push',
    kind: 'alert',
    preview: 'Maya’s Biology grade dropped',
    students: [{ id: MAYA, firstName: 'Maya' }],
    status: 'failed',
    createdAt: '2026-12-03T15:00:00.000Z',
    failedAt: '2026-12-03T15:00:00.000Z',
    failureReason: 'No push subscriptions found for user',
  },
];

describe('RecentMessagesCard', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('lists the latest five messages about the child sent to the viewer', async () => {
    listMock.mockResolvedValue({ success: true, data: RECENT, nextCursor: 'more' });
    render(<RecentMessagesCard studentId={MAYA} studentName="Maya" />);

    const list = await screen.findByTestId('recent-messages-list');
    expect(listMock).toHaveBeenCalledWith({ studentId: MAYA, limit: 5 });
    expect(screen.getByText('Recent messages about Maya sent to you')).toBeInTheDocument();
    expect(within(list).getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual([
      '/dashboard/messages/m1',
      '/dashboard/messages/m2',
    ]);
    expect(screen.getByTestId('message-row-m1')).toHaveTextContent('Missing-work summary');
    // Every row is about Maya: her name is not repeated on each.
    expect(within(list).queryByTestId('message-children')).not.toBeInTheDocument();
    expect(screen.getByTestId('message-row-m2')).toHaveTextContent(
      'No phone or browser was set up to get app notifications.'
    );
  });

  it('links "See all" to Messages narrowed to the child', async () => {
    listMock.mockResolvedValue({ success: true, data: RECENT, nextCursor: null });
    render(<RecentMessagesCard studentId={MAYA} studentName="Maya" />);

    await screen.findByTestId('recent-messages-list');
    expect(screen.getByTestId('link-see-all-messages')).toHaveAttribute(
      'href',
      `/dashboard/messages?studentId=${MAYA}`
    );
  });

  it('says when nothing has been sent about the child yet', async () => {
    listMock.mockResolvedValue({ success: true, data: [], nextCursor: null });
    render(<RecentMessagesCard studentId={MAYA} studentName="Maya" />);

    expect(await screen.findByTestId('recent-messages-empty')).toHaveTextContent(
      'Nothing has been sent to you about Maya yet.'
    );
  });

  it('offers to try again when the messages could not be loaded', async () => {
    listMock
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ success: true, data: RECENT, nextCursor: null });
    render(<RecentMessagesCard studentId={MAYA} studentName="Maya" />);

    const failed = await screen.findByTestId('recent-messages-error');
    fireEvent.click(within(failed).getByRole('button', { name: 'Try again' }));

    expect(await screen.findByTestId('recent-messages-list')).toBeInTheDocument();
  });
});
