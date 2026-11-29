import {
  describeSignInPage,
  fillSignInPage,
  signInTableFor,
  type ISignInPageState,
} from '@scholaracle/scraper-core';
import type { WebViewPageDriver } from '../scraper/WebViewPageDriver';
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

const UNLOCK_REASON = 'Unlock your saved school sign-in…';
const NAV_WAIT_MS = 4000;

export type PortalLoginPhaseOutcome = 'signed-in' | 'manual' | 'aborted';

export interface IPortalLoginPhaseRunner {
  readonly driver: WebViewPageDriver;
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
  driver: WebViewPageDriver,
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

export async function runPortalLoginPhase(
  runner: IPortalLoginPhaseRunner
): Promise<PortalLoginPhaseOutcome> {
  const { driver } = runner;
  let login = runner.credential;
  let wrongPasswordCount = 0;
  let triedReplacementPassword = false;
  let unlockedThisRun = false;

  for (let iteration = 0; iteration < 12; iteration++) {
    if (runner.isAborted()) return 'aborted';

    const page = await describePage(driver, login.provider);
    if (!page) {
      runner.onShowWebView();
      return 'manual';
    }

    const probeAction = decideAfterProbe({
      fillEnabled: login.fillEnabled,
      hasStoredPassword: login.password.length > 0,
      loginMethod: login.loginMethod,
      page,
    });

    if (probeAction === 'readPortal') return 'signed-in';
    if (probeAction === 'googleStop') {
      runner.onGoogleStop(googleSignInGuidance(login.provider, login.baseUrl, page));
      runner.onShowWebView();
      return 'manual';
    }
    if (probeAction === 'codeStepShow' || probeAction === 'newPasswordPageShow') {
      runner.onShowWebView();
      if (probeAction === 'newPasswordPageShow') {
        const saved = await runner.promptSaveAfterPortalNewPassword();
        if (saved && saved.length > 0) {
          await runner.store.replacePassword(runner.credentialKey, saved);
        }
      }
      return 'manual';
    }
    if (probeAction === 'showPage') {
      runner.onShowWebView();
      return 'manual';
    }

    if (probeAction === 'askUnlock') {
      if (!unlockedThisRun) {
        const unlockResult = await runner.unlock.unlock(UNLOCK_REASON);
        const afterUnlock = decideAfterUnlock(unlockResult);
        if (afterUnlock === 'showPage') {
          runner.onShowWebView();
          return 'manual';
        }
        unlockedThisRun = true;
      }

      const table = signInTableFor(login.provider);
      if (!table) {
        runner.onShowWebView();
        return 'manual';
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
        return 'manual';
      }

      await driver.sleep(NAV_WAIT_MS);
      const pageAfter = await describePage(driver, login.provider);
      if (!pageAfter) {
        runner.onShowWebView();
        return 'manual';
      }

      if (pageAfter.kind === 'not-sign-in') return 'signed-in';

      if (isWrongPasswordStillShowing(pageAfter)) {
        wrongPasswordCount += 1;
      }

      const reprobeAction = decideAfterReprobe({
        page: pageAfter,
        wrongPasswordCount,
        triedReplacementPassword,
      });

      if (reprobeAction === 'readPortal') return 'signed-in';
      if (reprobeAction === 'forgetAndShow') {
        await runner.store.forgetPassword(runner.credentialKey);
        runner.onShowWebView();
        return 'manual';
      }
      if (reprobeAction === 'askNewPassword') {
        const next = await runner.promptNewPassword(
          'The portal refused your saved password. Enter the new password to continue.'
        );
        if (!next || next.length === 0) {
          runner.onShowWebView();
          return 'manual';
        }
        await runner.store.replacePassword(runner.credentialKey, next);
        triedReplacementPassword = true;
        const updated = await runner.store.read(runner.credentialKey);
        if (updated) login = updated;
        continue;
      }

      runner.onShowWebView();
      return 'manual';
    }

    runner.onShowWebView();
    return 'manual';
  }

  runner.onShowWebView();
  return 'manual';
}
