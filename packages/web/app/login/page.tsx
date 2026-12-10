'use client';

import { Suspense, useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { ScholarmancyLogo } from '@/components/brand/ScholarmancyLogo';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { OAuthButtons, type OAuthProviderId } from '@/components/auth/OAuthButtons';
import { authApi } from '@/lib/api/auth';
import { apiClient } from '@/lib/api/client';
import { getTokenRole } from '@/lib/jwt';
import { postLoginDestination } from '@/lib/auth/destinationForRole';
import {
  claimMagicTokenOnce,
  magicTokenFromSearchParam,
  releaseMagicTokenClaim,
} from '@/lib/auth/magicLogin';
import { markSetPasswordPrompt } from '@/lib/sharing/setPasswordPrompt';
import { takeSessionRedirectReason } from '@/lib/auth/clearParentSession';
import { FormErrorAlert, FormStatusAlert } from '@/components/common';

/** How long the sign-in page waits for a remembered sign-in to renew before it shows its form. */
const RENEWAL_WAIT_MS = 5000;

/**
 * Whether the browser holds the cookie the middleware reads. A renewal that leaves no cookie
 * (cookies blocked) must not send the visitor on: the middleware would send them straight back.
 */
function hasSignInCookie(): boolean {
  return document.cookie.split('; ').some((part) => part.startsWith('auth_token='));
}

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(true);
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isRenewing, setIsRenewing] = useState(false);
  const [hasOAuth, setHasOAuth] = useState(false);
  // The API client's redirect to /login?reason=session_expired is dropped by the browser when a
  // reload or typed URL is already in flight; the reason then arrives through sessionStorage.
  const [rememberedSessionExpired, setRememberedSessionExpired] = useState(false);
  const isBusy = isLoading || isRenewing;
  const redirectTo = searchParams.get('redirect');
  const sessionExpired = searchParams.get('reason') === 'session_expired' || rememberedSessionExpired;
  const resetSuccess = searchParams.get('reset') === 'success';
  const magicToken = magicTokenFromSearchParam(searchParams.get('magic'));

  useEffect(() => {
    if (takeSessionRedirectReason() === 'session_expired') setRememberedSessionExpired(true);
  }, []);

  // "Remember me" keeps a refresh token for weeks, but the cookie the middleware reads lasts 15
  // minutes. A parent who comes back after that (a closed tab, or a few minutes on the store's
  // payment page) is sent here still remembered: renew the sign-in and go on to the page they
  // asked for. The form is for a refusal. A one-time link signs in whoever it was sent to, so it
  // goes first.
  const hasTriedRenewal = useRef(false);
  useEffect(() => {
    if (hasTriedRenewal.current || magicToken !== null) {
      return;
    }
    hasTriedRenewal.current = true;
    if (apiClient.getRefreshToken() === null) {
      return;
    }
    setIsRenewing(true);
    void (async () => {
      const isRenewed = await Promise.race([
        apiClient.renewSession(),
        new Promise<boolean>((resolve) => setTimeout(() => resolve(false), RENEWAL_WAIT_MS)),
      ]);
      if (isRenewed && hasSignInCookie()) {
        const role = getTokenRole(localStorage.getItem('auth_token')) ?? undefined;
        router.replace(postLoginDestination(role, redirectTo));
        return;
      }
      setIsRenewing(false);
    })();
  }, [magicToken, redirectTo, router]);

  useEffect(() => {
    if (magicToken === null || typeof sessionStorage === 'undefined') {
      return;
    }
    if (!claimMagicTokenOnce(magicToken, sessionStorage)) {
      return;
    }
    setIsLoading(true);
    setError('');
    void (async () => {
      const result = await authApi.loginWithMagicToken(magicToken);
      if (result.success) {
        // An account created by accepting a sharing invitation has a password it never saw:
        // the dashboard shows a one-time, dismissible "Set a password" banner (sharing-spec §4.4).
        if (result.forcePasswordReset && result.user?.id) markSetPasswordPrompt(result.user.id);
        router.push(postLoginDestination(result.user?.role, redirectTo));
        return;
      }
      releaseMagicTokenClaim(magicToken, sessionStorage);
      setError(result.error ?? 'That sign-in link expired. Ask a parent for a new QR code.');
      setIsLoading(false);
    })();
  }, [magicToken, redirectTo, router]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setIsLoading(true);

    try {
      const result = await authApi.login(email, password, rememberMe);

      if (result.success) {
        if (result.forcePasswordReset && result.user?.email) {
          router.push(
            `/forgot-password?required=1&email=${encodeURIComponent(result.user.email)}`
          );
        } else {
          const dest = postLoginDestination(result.user?.role, redirectTo);
          router.push(dest);
        }
      } else {
        setError(result.error ?? 'Login failed');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'An error occurred');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-gray-50 px-4">
      <Card className="w-full max-w-md">
        <CardHeader className="space-y-1 items-center text-center">
          <ScholarmancyLogo size={64} className="rounded-2xl mb-1" />
          <CardTitle className="text-2xl font-bold">Scholarmancy</CardTitle>
          <CardDescription>
            {magicToken !== null ? 'Signing you in' : 'Sign in to your account'}
          </CardDescription>
        </CardHeader>
        {magicToken !== null ? (
          <CardContent className="space-y-4">
            {error && <FormErrorAlert>{error}</FormErrorAlert>}
            {error ? (
              <p className="text-center text-sm text-muted-foreground">
                <Link href="/login" className="font-medium text-blue-600 hover:underline">
                  Sign in with email
                </Link>
              </p>
            ) : (
              <p className="text-center text-sm text-muted-foreground" data-testid="magic-login-pending">
                Opening studio…
              </p>
            )}
          </CardContent>
        ) : (
        <form data-testid="form-login" onSubmit={handleSubmit}>
          <CardContent className="space-y-4">
            {sessionExpired && (
              <FormStatusAlert variant="warning" data-testid="message-session-expired">
                Your session expired. Please sign in again.
              </FormStatusAlert>
            )}
            {resetSuccess && (
              <FormStatusAlert variant="success" data-testid="message-reset-success">
                Password updated. You can sign in with your new password.
              </FormStatusAlert>
            )}
            {error && <FormErrorAlert>{error}</FormErrorAlert>}
            <div className="space-y-2">
              <Label htmlFor="email">Email</Label>
              <Input
                id="email"
                name="email"
                data-testid="input-email"
                type="email"
                placeholder="name@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                disabled={isBusy}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="password">Password</Label>
              <Input
                id="password"
                name="password"
                data-testid="input-password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                disabled={isBusy}
              />
              <div className="flex items-center justify-between text-sm">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={rememberMe}
                    onChange={(e) => setRememberMe(e.target.checked)}
                    disabled={isBusy}
                    className="h-6 w-6 shrink-0 rounded border-gray-300"
                    data-testid="input-remember-me"
                  />
                  <span>Remember me</span>
                </label>
                <Link
                  href="/forgot-password"
                  className="inline-flex min-h-11 min-w-11 items-center justify-center px-2 font-medium text-blue-600 hover:underline dark:text-blue-400"
                  data-testid="link-forgot-password"
                >
                  Forgot password?
                </Link>
              </div>
            </div>
          </CardContent>
          <CardFooter className="flex flex-col space-y-4">
            <OAuthButtons
              disabled={isBusy}
              onError={setError}
              onProvidersResolved={(ids: OAuthProviderId[]) => setHasOAuth(ids.length > 0)}
            />
            {hasOAuth && (
              <div className="relative text-center text-sm text-gray-600 dark:text-gray-400">
                <span className="bg-white px-2 dark:bg-gray-900">or</span>
              </div>
            )}
            <Button type="submit" className="w-full" disabled={isBusy} data-testid="button-login">
              {isBusy ? 'Signing in...' : 'Sign in'}
            </Button>
            <div className="text-center text-sm text-gray-600 dark:text-gray-400">
              Don&apos;t have an account?{' '}
              <Link href="/register" className="font-medium text-blue-600 hover:underline dark:text-blue-400" data-testid="link-register">
                Sign up
              </Link>
            </div>
            <div className="text-center text-xs text-gray-600 dark:text-gray-400">
              <Link href="/privacy" className="hover:underline">Privacy</Link>
              {' · '}
              <Link href="/terms" className="hover:underline">Terms</Link>
              {' · '}
              <Link href="/support" className="hover:underline">Support</Link>
            </div>
          </CardFooter>
        </form>
        )}
      </Card>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-gray-50 px-4">
          <Card className="w-full max-w-md">
            <CardHeader>
              <CardTitle className="text-2xl font-bold">Welcome back</CardTitle>
              <CardDescription>Sign in to your Scholarmancy account</CardDescription>
            </CardHeader>
            <CardContent>
              <p className="text-center text-muted-foreground">Loading…</p>
            </CardContent>
          </Card>
        </div>
      }
    >
      <LoginForm />
    </Suspense>
  );
}