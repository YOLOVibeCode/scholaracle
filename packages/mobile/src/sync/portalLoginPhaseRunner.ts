import {
  describeSignInPage,
  fillSignInPage,
  signInTableFor,
  startCanvasSessionFromToken,
  type IPageDriver,
  type ISignInPageState,
} from '@scholaracle/scraper-core';
import type { IDeviceUnlock } from '../credentials/deviceUnlock';
import type { IPortalLogin, IPortalLoginStore } from '../credentials/portalLoginStore';
import { isE2eAllowInsecurePortalEnabled } from './e2eTestSettings';
import {
  decideAfterFill,
  decideAfterProbe,
  decideAfterReprobe,
  decideAfterUnlock,
  isWrongPasswordStillShowing,
} from './portalSignInStep';
import type { IGoogleSignInGuidance } from './googleSignInGuidance';
import { googleSignInGuidance } from './googleSignInGuidance';
import { signInFailureCodeForPage, type SignInFailureCode } from './signInFailureCodes';

const UNLOCK_REASON = 'Unlock your saved school sign-in…';
const NAV_WAIT_MS = 4000;

export interface IPortalLoginPhaseFailure {
  readonly code: SignInFailureCode;
  readonly detail: string;
}

export type PortalLoginPhaseOutcome =
  | { readonly status: 'signed-in' }
  | { readonly status: 'aborted' }
  | { readonly status: 'manual'; readonly failure?: IPortalLoginPhaseFailure };

function signedIn(): PortalLoginPhaseOutcome {
  return { status: 'signed-in' };
}

function aborted(): PortalLoginPhaseOutcome {
  return { status: 'aborted' };
}

function manual(failure?: IPortalLoginPhaseFailure): PortalLoginPhaseOutcome {
  return failure ? { status: 'manual', failure } : { status: 'manual' };
}

export interface IPortalLoginPhaseRunner {
  readonly driver: IPageDriver;
  readonly credential: IPortalLogin;
  readonly credentialKey: string;
  readonly store: IPortalLoginStore;
  readonly unlock: IDeviceUnlock;
  readonly onGoogleStop: (guidance: IGoogleSignInGuidance) => void;
  readonly onShowWebView: () => void;
  readonly promptNewPassword: (message: string) => Promise<string | null>;
  readonly promptSaveAfterPortalNewPassword: () => Promise<string | null>;
  readonly isAborted: () => boolean;
}

async function describePage(
  driver: IPageDriver,
  provider: IPortalLogin['provider']
): Promise<ISignInPageState | null> {
  const table = signInTableFor(provider);
  if (!table) return null;
  try {
    return await driver.evaluate(describeSignInPage, table);
  } catch {
    return null;
  }
}

function expectedOrigin(baseUrl: string): string {
  return baseUrl.replace(/^(https?:\/\/[^/]+).*$/, '$1').replace(/\/$/, '');
}

async function runCanvasTokenPhase(
  runner: IPortalLoginPhaseRunner
): Promise<PortalLoginPhaseOutcome> {
  if (runner.isAborted()) return aborted();
  const unlocked = decideAfterUnlock(await runner.unlock.unlock(UNLOCK_REASON));
  if (unlocked !== 'fill') {
    runner.onShowWebView();
    return manual();
  }
  try {
    const origin = expectedOrigin(runner.credential.baseUrl);
    const result = await runner.driver.evaluate(startCanvasSessionFromToken, {
      token: runner.credential.password,
      expectedOrigin: origin,
    });
    if (result.done !== 'ok' || !result.sessionUrl) {
      runner.onShowWebView();
      return manual({
        code: 'LOGIN_FAILED',
        detail:
          result.refusal === 'rejected'
            ? 'The Canvas access token was rejected. Create a new token and save it.'
            : 'Could not start a Canvas session from the saved token.',
      });
    }
    await runner.driver.goto(result.sessionUrl, { waitUntil: 'load' });
    await runner.driver.sleep(NAV_WAIT_MS);
  } catch {
    runner.onShowWebView();
    return manual({
      code: 'LOGIN_FAILED',
      detail: 'Could not start a Canvas session from the saved token.',
    });
  }
  const page = await describePage(runner.driver, 'canvas');
  if (page?.kind === 'not-sign-in') return signedIn();
  runner.onShowWebView();
  return manual({
    code: 'LOGIN_FAILED',
    detail: 'The Canvas token did not finish sign-in. Open the portal and continue.',
  });
}

export async function runPortalLoginPhase(
  runner: IPortalLoginPhaseRunner
): Promise<PortalLoginPhaseOutcome> {
  if (runner.credential.loginMethod === 'token') {
    return runCanvasTokenPhase(runner);
  }
  const { driver } = runner;
  let login = runner.credential;
  let wrongPasswordCount = 0;
  let triedReplacementPassword = false;
  let unlockedThisRun = false;

  for (let iteration = 0; iteration < 12; iteration++) {
    if (runner.isAborted()) return aborted();

    const page = await describePage(driver, login.provider);
    if (!page) {
      runner.onShowWebView();
      return manual();
    }

    const probeAction = decideAfterProbe({
      fillEnabled: login.fillEnabled,
      hasStoredPassword: login.password.length > 0,
      loginMethod: login.loginMethod,
      page,
    });

    if (probeAction === 'readPortal') return signedIn();
    if (probeAction === 'googleStop') {
      const guidance = googleSignInGuidance(login.provider, login.baseUrl, page);
      runner.onGoogleStop(guidance);
      runner.onShowWebView();
      return manual({
        code: signInFailureCodeForPage(page.kind),
        detail: guidance.title,
      });
    }
    if (probeAction === 'codeStepShow' || probeAction === 'newPasswordPageShow') {
      runner.onShowWebView();
      if (probeAction === 'newPasswordPageShow') {
        const saved = await runner.promptSaveAfterPortalNewPassword();
        if (saved && saved.length > 0) {
          await runner.store.replacePassword(runner.credentialKey, saved);
        }
        return manual();
      }
      return manual({
        code: signInFailureCodeForPage(page.kind),
        detail: 'The portal is asking for a verification code. Sign in manually to continue.',
      });
    }
    if (probeAction === 'showPage') {
      runner.onShowWebView();
      return manual();
    }

    if (probeAction === 'askUnlock') {
      if (!unlockedThisRun) {
        const unlockResult = await runner.unlock.unlock(UNLOCK_REASON);
        const afterUnlock = decideAfterUnlock(unlockResult);
        if (afterUnlock === 'showPage') {
          runner.onShowWebView();
          return manual();
        }
        unlockedThisRun = true;
      }

      const table = signInTableFor(login.provider);
      if (!table) {
        runner.onShowWebView();
        return manual();
      }

      const fill = await driver.evaluate(fillSignInPage, {
        table,
        username: login.username,
        password: login.password,
        expectedOrigin: expectedOrigin(login.baseUrl),
        allowInsecure: isE2eAllowInsecurePortalEnabled() ? true : undefined,
      });

      const afterFill = decideAfterFill({ fill });
      if (afterFill === 'showPage') {
        runner.onShowWebView();
        return manual({
          code: 'LOGIN_FAILED',
          detail:
            fill.done === 'refused'
              ? (fill.refusal ?? 'Could not fill the sign-in form on this page.')
              : 'Could not fill the sign-in form on this page.',
        });
      }

      await driver.sleep(NAV_WAIT_MS);
      const pageAfter = await describePage(driver, login.provider);
      if (!pageAfter) {
        runner.onShowWebView();
        return manual();
      }

      if (pageAfter.kind === 'not-sign-in') return signedIn();

      if (isWrongPasswordStillShowing(pageAfter)) {
        wrongPasswordCount += 1;
      }

      const reprobeAction = decideAfterReprobe({
        page: pageAfter,
        wrongPasswordCount,
        triedReplacementPassword,
      });

      if (reprobeAction === 'readPortal') return signedIn();
      if (reprobeAction === 'googleStop') {
        const guidance = googleSignInGuidance(login.provider, login.baseUrl, pageAfter);
        runner.onGoogleStop(guidance);
        runner.onShowWebView();
        return manual({
          code: signInFailureCodeForPage(pageAfter.kind),
          detail: guidance.title,
        });
      }
      if (reprobeAction === 'codeStepShow') {
        runner.onShowWebView();
        return manual({
          code: signInFailureCodeForPage(pageAfter.kind),
          detail: 'The portal is asking for a verification code. Sign in manually to continue.',
        });
      }
      if (reprobeAction === 'forgetAndShow') {
        await runner.store.forgetPassword(runner.credentialKey);
        runner.onShowWebView();
        return manual({
          code: 'LOGIN_FAILED',
          detail: 'The saved password was rejected. Sign in manually and save a new password.',
        });
      }
      if (reprobeAction === 'askNewPassword') {
        const next = await runner.promptNewPassword(
          'The portal refused your saved password. Enter the new password to continue.'
        );
        if (!next || next.length === 0) {
          runner.onShowWebView();
          return manual();
        }
        await runner.store.replacePassword(runner.credentialKey, next);
        triedReplacementPassword = true;
        const updated = await runner.store.read(runner.credentialKey);
        if (updated) login = updated;
        continue;
      }

      runner.onShowWebView();
      return manual(
        wrongPasswordCount > 0
          ? {
              code: 'LOGIN_FAILED',
              detail: 'The sign-in form is still showing after auto sign-in.',
            }
          : undefined
      );
    }

    runner.onShowWebView();
    return manual();
  }

  runner.onShowWebView();
  return manual({
    code: 'LOGIN_FAILED',
    detail: 'Auto sign-in did not complete after several attempts.',
  });
}
