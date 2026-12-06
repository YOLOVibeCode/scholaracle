/**
 * Messages: every email, text and app notification sent to the signed-in adult, by day, with
 * filters by child and channel and "Load more".
 *
 * @jest-environment jsdom
 */
import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { IMessageSummary } from '@scholaracle/contracts';
import MessagesPage from './page';
import { messagesApi } from '@/lib/api/messages';
import { studentsApi } from '@/lib/api/students';
import { ApiClientError } from '@/lib/api/client';

const replace = jest.fn();
let search = new URLSearchParams();

jest.mock('next/navigation', () => ({
  useRouter: () => ({ replace, push: jest.fn() }),
  useSearchParams: () => search,
}));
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
jest.mock('@/lib/api/students', () => ({
  studentsApi: { getAll: jest.fn() },
}));

const listMock = messagesApi.list as jest.MockedFunction<typeof messagesApi.list>;
const studentsMock = studentsApi.getAll as jest.MockedFunction<typeof studentsApi.getAll>;

const MAYA = '65b000000000000000000001';
const LEO = '65b000000000000000000002';

/** Today just after midnight and yesterday late: "Today" and "Yesterday" whenever this runs. */
function localIso(daysAgo: number, hour: number, minute = 0): string {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo, hour, minute).toISOString();
}

function message(overrides: Partial<IMessageSummary> & { id: string }): IMessageSummary {
  return {
    channel: 'email',
    kind: 'digest',
    preview: 'Your daily digest',
    students: [],
    status: 'sent',
    createdAt: localIso(0, 0, 5),
    sentAt: localIso(0, 0, 5),
    ...overrides,
  };
}

const PAGE_ONE: IMessageSummary[] = [
  message({
    id: 'm1',
    channel: 'sms',
    kind: 'text_summary',
    preview: 'Scholarmancy: Maya has 2 missing assignments',
    students: [
      { id: MAYA, firstName: 'Maya' },
      { id: LEO, firstName: 'Leo' },
    ],
    status: 'delivered',
    sentAt: localIso(0, 0, 10),
  }),
  message({ id: 'm2', subject: 'Your digest for Thursday', students: [{ id: MAYA, firstName: 'Maya' }] }),
  message({
    id: 'm3',
    channel: 'sms',
    kind: 'alert',
    preview: 'Scholarmancy: Leo has a new missing assignment',
    students: [{ id: LEO, firstName: 'Leo' }],
    status: 'failed',
    sentAt: undefined,
    failedAt: localIso(1, 23),
    failureReason: 'opted_out',
  }),
];

function renderAt(query = ''): void {
  search = new URLSearchParams(query);
  render(<MessagesPage />);
}

describe('Messages page', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    search = new URLSearchParams();
    studentsMock.mockResolvedValue([
      { id: MAYA, name: 'Maya Rivera' },
      { id: LEO, name: 'Leo Rivera' },
    ] as unknown as Awaited<ReturnType<typeof studentsApi.getAll>>);
    listMock.mockResolvedValue({ success: true, data: PAGE_ONE, nextCursor: null });
  });

  it('lists the messages by day, with channel, children, time and status in plain words', async () => {
    renderAt();

    const list = await screen.findByTestId('messages-list');
    expect(listMock).toHaveBeenCalledWith({ limit: 25 });
    expect(within(list).getAllByTestId('messages-day').map((h) => h.textContent)).toEqual([
      'Today',
      'Yesterday',
    ]);

    const text = screen.getByTestId('message-row-m1');
    expect(text).toHaveAttribute('href', '/dashboard/messages/m1');
    expect(within(text).getByRole('img', { name: 'Text' })).toBeInTheDocument();
    expect(text).toHaveTextContent('Scholarmancy: Maya has 2 missing assignments');
    expect(text).toHaveTextContent('Daily text summary');
    expect(within(text).getByTestId('message-children')).toHaveTextContent('Maya and Leo');
    expect(within(text).getByTestId('message-status')).toHaveTextContent('Delivered');

    const email = screen.getByTestId('message-row-m2');
    expect(within(email).getByRole('img', { name: 'Email' })).toBeInTheDocument();
    expect(email).toHaveTextContent('Your digest for Thursday');

    const failed = screen.getByTestId('message-row-m3');
    expect(within(failed).getByTestId('message-status')).toHaveTextContent('Not sent');
    expect(within(failed).getByTestId('message-failure')).toHaveTextContent(/replied STOP/);
    expect(failed).not.toHaveTextContent('opted_out');
  });

  it('offers only the children the viewer can see, and puts the choice in the address', async () => {
    renderAt();
    await screen.findByTestId('messages-list');

    const select = screen.getByTestId('filter-child') as HTMLSelectElement;
    await waitFor(() => expect(select.options).toHaveLength(3));
    expect([...select.options].map((o) => o.textContent)).toEqual([
      'All children',
      'Maya Rivera',
      'Leo Rivera',
    ]);

    fireEvent.change(select, { target: { value: LEO } });

    expect(replace).toHaveBeenCalledWith(`/dashboard/messages?studentId=${LEO}`, { scroll: false });
  });

  it('asks the API for the child and channel in the address', async () => {
    renderAt(`studentId=${MAYA}&channel=sms`);

    await screen.findByTestId('messages-list');
    expect(listMock).toHaveBeenCalledWith({ limit: 25, studentId: MAYA, channel: 'sms' });
    expect(screen.getByTestId('filter-channel-sms')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('filter-channel-all')).toHaveAttribute('aria-pressed', 'false');
    await waitFor(() =>
      expect((screen.getByTestId('filter-child') as HTMLSelectElement).value).toBe(MAYA)
    );
  });

  it('keeps the child when the channel changes, and drops a channel it does not know', async () => {
    renderAt(`studentId=${MAYA}&channel=fax`);
    await screen.findByTestId('messages-list');
    expect(listMock).toHaveBeenCalledWith({ limit: 25, studentId: MAYA });

    fireEvent.click(screen.getByTestId('filter-channel-email'));

    expect(replace).toHaveBeenCalledWith(
      `/dashboard/messages?studentId=${MAYA}&channel=email`,
      { scroll: false }
    );
  });

  it('loads the next page from the cursor and adds it below', async () => {
    listMock
      .mockResolvedValueOnce({ success: true, data: PAGE_ONE.slice(0, 2), nextCursor: 'cursor-1' })
      .mockResolvedValueOnce({ success: true, data: PAGE_ONE.slice(1), nextCursor: null });
    renderAt();
    await screen.findByTestId('message-row-m2');
    expect(screen.queryByTestId('message-row-m3')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('button-load-more'));

    await screen.findByTestId('message-row-m3');
    expect(listMock).toHaveBeenLastCalledWith({ cursor: 'cursor-1', limit: 25 });
    // m2 came again on the second page: it is listed once.
    expect(screen.getAllByTestId('message-row-m2')).toHaveLength(1);
    expect(screen.queryByTestId('button-load-more')).not.toBeInTheDocument();
  });

  it('says what will appear here when nothing has been sent yet', async () => {
    listMock.mockResolvedValue({ success: true, data: [], nextCursor: null });
    renderAt();

    const empty = await screen.findByTestId('messages-empty');
    expect(empty).toHaveTextContent('Nothing has been sent to you yet.');
    expect(empty).toHaveTextContent(/alerts, daily summaries, reminders and sign-in links/);
    expect(empty).toHaveTextContent(/whether each one\s+arrived/);
  });

  it('offers to show everything when the filters match nothing', async () => {
    listMock.mockResolvedValue({ success: true, data: [], nextCursor: null });
    renderAt('channel=push');

    const empty = await screen.findByTestId('messages-empty');
    expect(empty).toHaveTextContent('No messages match these filters.');
    fireEvent.click(within(empty).getByRole('button', { name: 'Show all messages' }));
    expect(replace).toHaveBeenCalledWith('/dashboard/messages', { scroll: false });
  });

  it('says so when the child in the link is not one the viewer follows', async () => {
    listMock.mockRejectedValue(new ApiClientError('Student not found', 404, 'NOT_FOUND'));
    renderAt('studentId=65b000000000000000000009');

    expect(
      await screen.findByText('That child is not on your account, or you no longer follow them.')
    ).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('button-show-all'));
    expect(replace).toHaveBeenCalledWith('/dashboard/messages', { scroll: false });
  });

  it('shows a failure to load with a way to try again', async () => {
    listMock.mockRejectedValueOnce(new ApiClientError('Unable to reach the server.', 0));
    renderAt();

    expect(await screen.findByText('Unable to reach the server.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect(await screen.findByTestId('messages-list')).toBeInTheDocument();
  });

  it('lets the filters wrap on a phone', async () => {
    renderAt();
    await screen.findByTestId('messages-list');

    expect(screen.getByTestId('message-filters').className.split(/\s+/)).toContain('flex-wrap');
  });
});
