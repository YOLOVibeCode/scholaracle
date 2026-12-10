/**
 * The login page says "session expired" from the URL reason, and from the reason the API client
 * remembered when its own redirect lost to a reload that was already in flight.
 * @jest-environment jsdom
 */
import '@testing-library/jest-dom';
import { act, render, screen, waitFor } from '@testing-library/react';
import LoginPage from './page';
import { SESSION_REDIRECT_REASON_KEY } from '@/lib/auth/clearParentSession';
import { authApi } from '@/lib/api/auth';
import { apiClient } from '@/lib/api/client';

const searchParams = new Map<string, string>();
const push = jest.fn();
const replace = jest.fn();

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace }),
  useSearchParams: () => ({
    get: (key: string) => searchParams.get(key) ?? null,
    toString: () => '',
  }),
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
jest.mock('next/image', () => ({
  __esModule: true,
  default: (props: { alt: string; 'data-testid'?: string }) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img alt={props.alt} data-testid={props['data-testid']} />
  ),
}));
jest.mock('@/components/auth/OAuthButtons', () => ({ OAuthButtons: () => null }));
jest.mock('@/lib/api/auth', () => ({
  authApi: { login: jest.fn(), loginWithMagicToken: jest.fn() },
}));

describe('LoginPage session-expired notice', () => {
  beforeEach(() => {
    searchParams.clear();
    sessionStorage.clear();
  });

  it('shows the notice when the URL carries the reason', async () => {
    searchParams.set('reason', 'session_expired');
    render(<LoginPage />);
    expect(await screen.findByTestId('message-session-expired')).toBeInTheDocument();
  });

  it('shows the notice from the remembered reason when the URL has none, and consumes it', async () => {
    sessionStorage.setItem(SESSION_REDIRECT_REASON_KEY, 'session_expired');
    render(<LoginPage />);
    expect(await screen.findByTestId('message-session-expired')).toBeInTheDocument();
    expect(sessionStorage.getItem(SESSION_REDIRECT_REASON_KEY)).toBeNull();
  });

  it('shows no notice on a plain visit', async () => {
    render(<LoginPage />);
    await screen.findByTestId('form-login');
    expect(screen.queryByTestId('message-session-expired')).not.toBeInTheDocument();
  });

  it('shows the brand logo on a plain visit', async () => {
    render(<LoginPage />);
    await screen.findByTestId('form-login');
    expect(screen.getByTestId('logo')).toHaveAttribute('alt', 'Scholarmancy');
  });
});

/** A one-time link that opens a page (a short link from a text) comes back to that page. */
describe('LoginPage one-time sign-in link with a page to open', () => {
  const loginWithMagicToken = authApi.loginWithMagicToken as jest.Mock;

  beforeEach(() => {
    searchParams.clear();
    sessionStorage.clear();
    push.mockClear();
    loginWithMagicToken.mockReset();
    loginWithMagicToken.mockResolvedValue({
      success: true,
      user: { id: 'u1', email: 'dana@example.com', name: 'Dana', role: 'parent' },
    });
  });

  it('opens the page after signing in', async () => {
    const target = '/dashboard/students/abc?board=needs_attention#action-board';
    searchParams.set('magic', 'tok-1');
    searchParams.set('redirect', target);
    render(<LoginPage />);

    await waitFor(() => expect(push).toHaveBeenCalledWith(target));
    expect(loginWithMagicToken).toHaveBeenCalledWith('tok-1');
  });

  it.each([
    ['an absolute URL', 'https://evil.example/x'],
    ['a protocol-relative URL', '//evil.example'],
    ['javascript:', 'javascript:alert(1)'],
    ['a backslash', '/\\evil.example'],
  ])('goes to the dashboard instead of a redirect that is %s', async (_label, redirect) => {
    searchParams.set('magic', 'tok-2');
    searchParams.set('redirect', redirect);
    render(<LoginPage />);

    await waitFor(() => expect(push).toHaveBeenCalledWith('/dashboard'));
  });
});

/**
 * "Remember me" outlives the 15-minute cookie the middleware reads, so a remembered parent can be
 * sent here (after a closed tab, or minutes on the store's payment page). They get the page they
 * asked for, not a password prompt.
 */
describe('LoginPage with a remembered sign-in', () => {
  const login = authApi.login as jest.Mock;
  const loginWithMagicToken = authApi.loginWithMagicToken as jest.Mock;
  let renewSession: jest.SpyInstance;
  const tokenFor = (role: 'parent' | 'student'): string =>
    `h.${btoa(JSON.stringify({ userId: 'u1', role }))}.s`;
  const remember = (role: 'parent' | 'student' = 'parent'): void => {
    localStorage.setItem('refresh_token', 'refresh-1');
    localStorage.setItem('auth_token', tokenFor(role));
    // The real renewal writes this cookie; the spy stands in for it.
    document.cookie = 'auth_token=renewed; path=/';
  };
  const forgetCookie = (): void => {
    document.cookie = 'auth_token=; path=/; max-age=0';
  };

  beforeEach(() => {
    searchParams.clear();
    sessionStorage.clear();
    localStorage.clear();
    push.mockClear();
    replace.mockClear();
    login.mockReset();
    loginWithMagicToken.mockReset();
    renewSession = jest.spyOn(apiClient, 'renewSession').mockResolvedValue(true);
  });

  afterEach(() => {
    renewSession.mockRestore();
    localStorage.clear();
    forgetCookie();
  });

  it('renews the sign-in and opens the page that was asked for', async () => {
    remember();
    searchParams.set('redirect', '/dashboard/billing?checkout=return');
    render(<LoginPage />);

    await waitFor(() => expect(replace).toHaveBeenCalledWith('/dashboard/billing?checkout=return'));
    expect(renewSession).toHaveBeenCalledTimes(1);
    expect(login).not.toHaveBeenCalled();
  });

  it('opens the dashboard when no page was asked for', async () => {
    remember();
    render(<LoginPage />);

    await waitFor(() => expect(replace).toHaveBeenCalledWith('/dashboard'));
  });

  it('sends a remembered student to the studio', async () => {
    remember('student');
    searchParams.set('redirect', '/dashboard/billing');
    render(<LoginPage />);

    await waitFor(() => expect(replace).toHaveBeenCalledWith('/studio'));
  });

  it('goes to the dashboard instead of a redirect to another site', async () => {
    remember();
    searchParams.set('redirect', 'https://evil.example/x');
    render(<LoginPage />);

    await waitFor(() => expect(replace).toHaveBeenCalledWith('/dashboard'));
  });

  it('holds the form while it asks, then hands it over when the API refuses', async () => {
    remember();
    let answer: (isRenewed: boolean) => void = () => undefined;
    renewSession.mockReturnValue(new Promise<boolean>((resolve) => { answer = resolve; }));
    render(<LoginPage />);

    expect(await screen.findByTestId('button-login')).toBeDisabled();
    await act(async () => { answer(false); });

    expect(screen.getByTestId('button-login')).toBeEnabled();
    expect(screen.getByTestId('input-email')).toBeEnabled();
    expect(replace).not.toHaveBeenCalled();
    expect(screen.queryByTestId('message-session-expired')).not.toBeInTheDocument();
  });

  it('shows the form when the renewal left no cookie, so the middleware cannot bounce them back here', async () => {
    remember();
    forgetCookie();
    render(<LoginPage />);

    await waitFor(() => expect(renewSession).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByTestId('button-login')).toBeEnabled());
    expect(replace).not.toHaveBeenCalled();
  });

  it('shows the form when the answer does not come in time', async () => {
    jest.useFakeTimers();
    try {
      remember();
      renewSession.mockReturnValue(new Promise<boolean>(() => undefined));
      render(<LoginPage />);
      expect(screen.getByTestId('button-login')).toBeDisabled();

      await act(async () => { jest.advanceTimersByTime(5000); });

      expect(screen.getByTestId('button-login')).toBeEnabled();
      expect(replace).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  it('does not ask the API when nothing is remembered', async () => {
    render(<LoginPage />);

    expect(await screen.findByTestId('button-login')).toBeEnabled();
    expect(renewSession).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
  });

  it('leaves a one-time link to sign in whoever it was sent to', async () => {
    remember();
    loginWithMagicToken.mockResolvedValue({
      success: true,
      user: { id: 'u2', email: 'sam@example.com', name: 'Sam', role: 'parent' },
    });
    searchParams.set('magic', 'tok-3');
    render(<LoginPage />);

    await waitFor(() => expect(push).toHaveBeenCalledWith('/dashboard'));
    expect(renewSession).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
  });
});
