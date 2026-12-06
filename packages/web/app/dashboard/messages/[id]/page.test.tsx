/**
 * One message: header (channel, kind in plain words, children, time, status), the message as
 * it was sent, and a link to each child's board. An email's HTML only ever goes into an empty
 * sandbox, never into this page.
 *
 * @jest-environment jsdom
 */
import '@testing-library/jest-dom';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { IMessageDetail } from '@scholaracle/contracts';
import MessagePage from './page';
import { messagesApi } from '@/lib/api/messages';
import { emailHistoryApi } from '@/lib/api/email-history';
import { ApiClientError } from '@/lib/api/client';

jest.mock('next/navigation', () => ({
  useParams: () => ({ id: '65a000000000000000000001' }),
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
jest.mock('@/lib/api/email-history', () => ({
  emailHistoryApi: { resend: jest.fn() },
}));

const getMock = messagesApi.get as jest.MockedFunction<typeof messagesApi.get>;
const resendMock = emailHistoryApi.resend as jest.MockedFunction<typeof emailHistoryApi.resend>;

const MAYA = '65b000000000000000000001';
const LEO = '65b000000000000000000002';

function detail(overrides: Partial<IMessageDetail> = {}): IMessageDetail {
  return {
    id: '65a000000000000000000001',
    channel: 'email',
    kind: 'missing_summary',
    subject: 'Maya has 2 missing assignments',
    preview: 'Maya has 2 missing assignments',
    students: [{ id: MAYA, firstName: 'Maya' }],
    status: 'delivered',
    createdAt: '2026-12-04T15:00:00.000Z',
    sentAt: '2026-12-04T15:00:01.000Z',
    content: 'Maya has 2 missing assignments\nMath: Worksheet 4',
    html: '<p id="from-the-email">Maya has <b>2</b> missing assignments</p>',
    to: 'p***@example.com',
    ...overrides,
  };
}

function answer(data: IMessageDetail): void {
  getMock.mockResolvedValue({ success: true, data });
}

describe('Message page', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('heads the page with channel, kind in plain words, children, time, address and status', async () => {
    answer(detail());
    render(<MessagePage />);

    const header = await screen.findByTestId('message-header');
    expect(getMock).toHaveBeenCalledWith('65a000000000000000000001');
    expect(within(header).getByTestId('message-channel')).toHaveTextContent('Email');
    expect(within(header).getByTestId('message-kind')).toHaveTextContent('Missing-work summary');
    expect(within(header).getByRole('heading', { level: 1 })).toHaveTextContent(
      'Maya has 2 missing assignments'
    );
    expect(within(header).getByTestId('message-children')).toHaveTextContent('Maya');
    expect(header).toHaveTextContent('p***@example.com');
    expect(within(header).getByTestId('message-status')).toHaveTextContent('Delivered');
    expect(within(header).getByText(/2026/)).toBeInTheDocument();
    expect(screen.getByTestId('link-all-messages')).toHaveAttribute('href', '/dashboard/messages');
  });

  it('shows an email’s HTML only inside an empty sandbox, never in this page', async () => {
    answer(detail());
    render(<MessagePage />);

    const frame = await screen.findByTestId('message-email-frame');
    expect(frame.tagName).toBe('IFRAME');
    expect(frame.getAttribute('sandbox')).toBe('');
    const doc = frame.getAttribute('srcdoc') ?? '';
    expect(doc).toContain('<p id="from-the-email">Maya has <b>2</b> missing assignments</p>');
    expect(doc).toContain("default-src 'none'");
    expect(document.getElementById('from-the-email')).toBeNull();
    expect(screen.queryByTestId('message-text')).not.toBeInTheDocument();
  });

  it('shows a text as plain text, keeping its lines, and markup in it as characters', async () => {
    answer(
      detail({
        channel: 'sms',
        kind: 'text_summary',
        subject: undefined,
        html: undefined,
        preview: 'Scholarmancy: Maya and Leo',
        content: 'Scholarmancy: Maya and Leo\nMaya: 2 missing\n<b>Leo</b>: 1 missing',
        students: [
          { id: MAYA, firstName: 'Maya' },
          { id: LEO, firstName: 'Leo' },
        ],
        to: '+1***0100',
      })
    );
    render(<MessagePage />);

    const text = await screen.findByTestId('message-text');
    expect(text.textContent).toBe('Scholarmancy: Maya and Leo\nMaya: 2 missing\n<b>Leo</b>: 1 missing');
    expect(text.querySelector('b')).toBeNull();
    expect(screen.queryByTestId('message-email-frame')).not.toBeInTheDocument();
    expect(screen.getByTestId('message-channel')).toHaveTextContent('Text');
    expect(screen.getByTestId('message-kind')).toHaveTextContent('Daily text summary');
    expect(screen.getByTestId('message-children')).toHaveTextContent('Maya and Leo');
  });

  it('links each child’s board, opened on what needs attention', async () => {
    answer(
      detail({
        students: [
          { id: MAYA, firstName: 'Maya' },
          { id: LEO, firstName: 'Leo' },
        ],
      })
    );
    render(<MessagePage />);

    expect(await screen.findByRole('link', { name: "Open Maya's board" })).toHaveAttribute(
      'href',
      `/dashboard/students/${MAYA}?board=needs_attention`
    );
    expect(screen.getByRole('link', { name: "Open Leo's board" })).toHaveAttribute(
      'href',
      `/dashboard/students/${LEO}?board=needs_attention`
    );
  });

  describe('a texted summary', () => {
    const summaryText = (overrides: Partial<IMessageDetail> = {}): IMessageDetail =>
      detail({
        channel: 'sms',
        kind: 'text_summary',
        subject: 'Daily text summary',
        html: undefined,
        preview: 'Scholarmancy: Maya 3 missing (1 new), Leo 1.',
        content:
          'Scholarmancy: Maya 3 missing (1 new), Leo 1. scholarmancy.com/s/Ab3xK9pQ2z Reply STOP to opt out.',
        students: [
          { id: MAYA, firstName: 'Maya' },
          { id: LEO, firstName: 'Leo' },
        ],
        to: '+1***0100',
        summary: {
          generatedAt: '2026-12-04T22:00:00.000Z',
          children: [
            {
              studentId: MAYA,
              name: 'Maya',
              missingTotal: 3,
              missingNew: 1,
              items: [
                { title: 'Lab report', course: 'Biology', dueAt: '2026-12-02T18:00:00.000Z', daysAgo: 2, isNew: true },
                { title: 'Cell diagram', course: 'Biology', daysAgo: 14, isNew: false },
              ],
            },
            {
              studentId: LEO,
              name: 'Leo',
              missingTotal: 1,
              missingNew: 0,
              items: [{ title: 'Map quiz', course: 'Geography', daysAgo: 1, isNew: false }],
            },
          ],
        },
        ...overrides,
      });

    it('shows each child’s counts and missing work, new work marked, then the text as sent', async () => {
      answer(summaryText());
      render(<MessagePage />);

      const maya = await screen.findByTestId(`summary-child-${MAYA}`);
      expect(within(maya).getByRole('heading', { level: 2 })).toHaveTextContent('Maya');
      expect(within(maya).getByTestId('summary-counts')).toHaveTextContent('3 missing, 1 new');
      const items = within(maya).getAllByTestId('summary-item');
      expect(items.map((item) => item.textContent)).toEqual([
        expect.stringContaining('Lab report'),
        expect.stringContaining('Cell diagram'),
      ]);
      expect(within(items[0]!).getByTestId('summary-item-new')).toHaveTextContent('New');
      expect(within(items[0]!).getByText(/Biology · due .* · 2 days late/)).toBeInTheDocument();
      expect(within(items[1]!).queryByTestId('summary-item-new')).not.toBeInTheDocument();
      // A summary of 3 that lists 2 says there is more on the board.
      expect(within(maya).getByTestId('summary-more')).toHaveTextContent("And 1 more on Maya's board.");

      const leo = screen.getByTestId(`summary-child-${LEO}`);
      expect(within(leo).getByTestId('summary-counts')).toHaveTextContent('1 missing');
      expect(within(leo).queryByTestId('summary-more')).not.toBeInTheDocument();

      // The text itself is still there, below.
      expect(screen.getByTestId('message-text')).toHaveTextContent('Scholarmancy: Maya 3 missing (1 new)');
    });

    it('opens each child’s board from their part, once', async () => {
      answer(summaryText());
      render(<MessagePage />);

      expect(await screen.findByTestId(`summary-board-${MAYA}`)).toHaveAttribute(
        'href',
        `/dashboard/students/${MAYA}?board=needs_attention`
      );
      expect(screen.getByTestId(`summary-board-${LEO}`)).toHaveTextContent("Open Leo's board");
      expect(screen.getAllByRole('link', { name: "Open Maya's board" })).toHaveLength(1);
      expect(screen.queryByTestId('message-board-links')).not.toBeInTheDocument();
    });

    it('shows only the children the API still gives the reader', async () => {
      answer(
        summaryText({
          students: [{ id: LEO, firstName: 'Leo' }],
          summary: {
            generatedAt: '2026-12-04T22:00:00.000Z',
            children: [{ studentId: LEO, name: 'Leo', missingTotal: 1, missingNew: 0, items: [] }],
          },
        })
      );
      render(<MessagePage />);

      expect(await screen.findByTestId(`summary-child-${LEO}`)).toBeInTheDocument();
      expect(screen.queryByTestId(`summary-child-${MAYA}`)).not.toBeInTheDocument();
    });

    it('says so when none of its children are shared with the reader now', async () => {
      answer(summaryText({ students: [], summary: { generatedAt: '2026-12-04T22:00:00.000Z', children: [] } }));
      render(<MessagePage />);

      expect(await screen.findByTestId('text-summary-empty')).toBeInTheDocument();
    });

    it('shows the after-sync text the same way', async () => {
      answer(summaryText({ kind: 'missing_summary' }));
      render(<MessagePage />);

      expect(await screen.findByTestId('text-summary')).toBeInTheDocument();
    });
  });

  it('has no board links for a message about no child', async () => {
    answer(detail({ kind: 'sign_in', students: [], subject: 'Your sign-in link' }));
    render(<MessagePage />);

    await screen.findByTestId('message-header');
    expect(screen.queryByTestId('message-board-links')).not.toBeInTheDocument();
    expect(screen.queryByTestId('message-children')).not.toBeInTheDocument();
  });

  it('says why a message did not arrive, in plain words', async () => {
    answer(
      detail({
        channel: 'sms',
        html: undefined,
        status: 'failed',
        sentAt: undefined,
        failedAt: '2026-12-04T15:00:01.000Z',
        failureReason: 'no_consent',
      })
    );
    render(<MessagePage />);

    expect(await screen.findByTestId('message-status')).toHaveTextContent('Not sent');
    expect(screen.getByTestId('message-failure')).toHaveTextContent(
      'You have not agreed to get texts. Turn texts on in Settings.'
    );
  });

  it('says a message that is not the reader’s was not found', async () => {
    getMock.mockRejectedValue(new ApiClientError('Message not found', 404, 'NOT_FOUND'));
    render(<MessagePage />);

    expect(await screen.findByTestId('message-not-found')).toHaveTextContent(
      'This message was not found'
    );
  });

  it('emails an email again on request, to the address on the account', async () => {
    answer(detail());
    resendMock.mockResolvedValue({ success: true });
    render(<MessagePage />);

    fireEvent.click(await screen.findByTestId('button-resend-email'));

    expect(await screen.findByText('Sent again to the email address on your account.')).toBeInTheDocument();
    expect(resendMock).toHaveBeenCalledWith('65a000000000000000000001');
    expect(screen.getByTestId('button-resend-email')).toBeDisabled();
  });

  it('does not offer to send again a text or an expired sign-in link', async () => {
    answer(detail({ kind: 'sign_in' }));
    const { unmount } = render(<MessagePage />);
    await screen.findByTestId('message-header');
    expect(screen.queryByTestId('button-resend-email')).not.toBeInTheDocument();
    unmount();

    answer(detail({ channel: 'sms', html: undefined }));
    render(<MessagePage />);
    await screen.findByTestId('message-header');
    expect(screen.queryByTestId('button-resend-email')).not.toBeInTheDocument();
  });
});
