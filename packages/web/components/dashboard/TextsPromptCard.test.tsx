/**
 * The dashboard's "Get a text each school day" card: shown to a parent whose texts are not on,
 * linking to Settings at the number and the opt-in, and hidden for 14 days by "Not now".
 *
 * @jest-environment jsdom
 */
import '@testing-library/jest-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import { TextsPromptCard } from './TextsPromptCard';
import { settingsApi, type IUserSettingsResponse } from '@/lib/api/settings';

jest.mock('@/lib/api/settings', () => ({
  settingsApi: { update: jest.fn().mockResolvedValue(true) },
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

const NOW = new Date('2026-12-06T18:00:00.000Z');
const DAY_MS = 24 * 60 * 60 * 1000;
const daysAgo = (days: number): string => new Date(NOW.getTime() - days * DAY_MS).toISOString();

function settings(
  profile: { phone?: string; smsConsent?: boolean } = {},
  sms = false,
  dismissedAt?: string
): IUserSettingsResponse {
  return {
    dashboard: {
      gradeDisplay: 'letter',
      ...(dismissedAt !== undefined ? { textsPromptDismissedAt: dismissedAt } : {}),
    },
    notifications: { push: true, email: true, sms },
    alerts: { gradeDrop: 5, daysBeforeDeadline: 2, lowGradeThreshold: 80 },
    profile: {
      name: 'A Parent',
      email: 'parent@example.com',
      phone: profile.phone ?? '',
      smsConsent: profile.smsConsent ?? false,
      oauthProviders: [],
    },
  };
}

function renderCard(s: IUserSettingsResponse | null, followsChildren = true) {
  return render(<TextsPromptCard settings={s} followsChildren={followsChildren} now={() => NOW} />);
}

const classesOf = (element: HTMLElement): string[] => element.className.split(/\s+/);

describe('TextsPromptCard', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('asks a parent with no number, with a button to Settings at the phone section', () => {
    renderCard(settings());

    const card = screen.getByTestId('texts-prompt-card');
    expect(card).toHaveTextContent('Get a text each school day: add your mobile number');
    expect(screen.getByRole('region', { name: /get a text each school day/i })).toBe(card);
    expect(screen.getByTestId('texts-prompt-add-number')).toHaveAttribute(
      'href',
      '/dashboard/settings#phone'
    );
    expect(screen.getByTestId('texts-prompt-not-now')).toHaveTextContent('Not now');
  });

  it('is a calm card, not an alert', () => {
    renderCard(settings());
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    const card = screen.getByTestId('texts-prompt-card');
    expect(card.className).not.toMatch(/red|destructive|amber/);
  });

  it('asks a parent who has a number but no opt-in, or the SMS switch off', () => {
    const { unmount } = renderCard(settings({ phone: '+15125550100' }));
    expect(screen.getByTestId('texts-prompt-card')).toBeInTheDocument();
    unmount();
    renderCard(settings({ phone: '+15125550100', smsConsent: true }, false));
    expect(screen.getByTestId('texts-prompt-card')).toBeInTheDocument();
  });

  it('is gone once texts are on', () => {
    const { container } = renderCard(settings({ phone: '+15125550100', smsConsent: true }, true));
    expect(container).toBeEmptyDOMElement();
  });

  it('is not shown to an account that follows no child, or before the settings load', () => {
    const { container, rerender } = renderCard(settings(), false);
    expect(container).toBeEmptyDOMElement();
    rerender(<TextsPromptCard settings={null} followsChildren now={() => NOW} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('"Not now" hides it at once and keeps the time on the account', () => {
    const { container } = renderCard(settings());

    fireEvent.click(screen.getByTestId('texts-prompt-not-now'));

    expect(container).toBeEmptyDOMElement();
    expect(settingsApi.update).toHaveBeenCalledTimes(1);
    expect(settingsApi.update).toHaveBeenCalledWith({
      dashboard: { textsPromptDismissedAt: NOW.toISOString() },
    });
  });

  it('stays hidden for 14 days after "Not now", and comes back after that', () => {
    const { container, rerender } = renderCard(settings({}, false, daysAgo(3)));
    expect(container).toBeEmptyDOMElement();

    rerender(
      <TextsPromptCard
        settings={settings({}, false, daysAgo(13))}
        followsChildren
        now={() => NOW}
      />
    );
    expect(container).toBeEmptyDOMElement();

    rerender(
      <TextsPromptCard
        settings={settings({}, false, daysAgo(14))}
        followsChildren
        now={() => NOW}
      />
    );
    expect(screen.getByTestId('texts-prompt-card')).toBeInTheDocument();
  });

  // 375 px: the text and the two buttons stack, the text may be narrower than its longest
  // line, and the buttons wrap, so nothing is wider than the screen.
  it('stacks and wraps on a phone', () => {
    renderCard(settings());
    expect(classesOf(screen.getByTestId('texts-prompt-body'))).toEqual(
      expect.arrayContaining(['flex', 'flex-col', 'sm:flex-row'])
    );
    expect(classesOf(screen.getByTestId('texts-prompt-actions'))).toEqual(
      expect.arrayContaining(['flex', 'flex-wrap'])
    );
    const title = screen.getByText('Get a text each school day: add your mobile number');
    expect(classesOf(title.parentElement as HTMLElement)).toContain('min-w-0');
  });
});
