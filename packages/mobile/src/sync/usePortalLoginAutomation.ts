import { useCallback, useRef, useState, type MutableRefObject } from 'react';
import { portalLoginStore, type IPortalLogin } from '../credentials/portalLoginStore';
import { appDeviceUnlock } from '../credentials/appDeviceUnlock';
import type { WebViewPageDriver } from '../scraper/WebViewPageDriver';
import type { IGoogleSignInGuidance } from './googleSignInGuidance';
import { runPortalLoginPhase } from './portalLoginPhaseRunner';
import { newSignInRunId, reportPortalSignInFailure } from './reportPortalSignInFailure';

interface IPasswordPromptState {
  readonly message: string;
  readonly resolve: (value: string | null) => void;
}

export interface IUsePortalLoginAutomationResult {
  readonly googleGuidance: IGoogleSignInGuidance | null;
  readonly dismissGooglePanel: () => void;
  readonly openGooglePortalUrl: (url: string) => void;
  readonly passwordPrompt: IPasswordPromptState | null;
  readonly resolvePasswordPrompt: (value: string) => void;
  readonly cancelPasswordPrompt: () => void;
  readonly portalNewPasswordPrompt: IPasswordPromptState | null;
  readonly resolvePortalNewPasswordPrompt: (value: string) => void;
  readonly cancelPortalNewPasswordPrompt: () => void;
  readonly tryAutoSignIn: () => Promise<void>;
}

export interface IPortalSignInReportContext {
  readonly sourceId: string;
  readonly provider: string;
  readonly studentExternalId: string;
  readonly adapterVersion: string;
}

export function usePortalLoginAutomation(params: {
  readonly driver: WebViewPageDriver;
  readonly credential: IPortalLogin | null;
  readonly credentialKey: string;
  readonly onSignedIn: () => void;
  readonly onManual: () => void;
  readonly isActive: boolean;
  readonly cancelledRef: MutableRefObject<boolean>;
  readonly signInReportContext?: IPortalSignInReportContext;
}): IUsePortalLoginAutomationResult {
  const [googleGuidance, setGoogleGuidance] = useState<IGoogleSignInGuidance | null>(null);
  const [passwordPrompt, setPasswordPrompt] = useState<IPasswordPromptState | null>(null);
  const [portalNewPasswordPrompt, setPortalNewPasswordPrompt] =
    useState<IPasswordPromptState | null>(null);
  const isRunningAuto = useRef(false);

  const promptNewPassword = useCallback((message: string): Promise<string | null> => {
    return new Promise((resolve) => {
      setPasswordPrompt({ message, resolve });
    });
  }, []);

  const promptSaveAfterPortalNewPassword = useCallback((): Promise<string | null> => {
    return new Promise((resolve) => {
      setPortalNewPasswordPrompt({
        message:
          'After you set a new password on the school site, enter it here so the next sync can sign in for you.',
        resolve,
      });
    });
  }, []);

  const tryAutoSignIn = useCallback(async (): Promise<void> => {
    if (
      !params.isActive ||
      !params.credential ||
      isRunningAuto.current ||
      params.cancelledRef.current
    ) {
      return;
    }
    isRunningAuto.current = true;
    try {
      const outcome = await runPortalLoginPhase({
        driver: params.driver,
        credential: params.credential,
        credentialKey: params.credentialKey,
        store: portalLoginStore,
        unlock: appDeviceUnlock(),
        onGoogleStop: (g) => setGoogleGuidance(g),
        onShowWebView: params.onManual,
        promptNewPassword,
        promptSaveAfterPortalNewPassword,
        isAborted: () => params.cancelledRef.current,
      });
      if (params.cancelledRef.current) return;
      if (outcome.status === 'signed-in') params.onSignedIn();
      else if (outcome.status === 'manual') {
        if (outcome.failure && params.signInReportContext) {
          const ctx = params.signInReportContext;
          void reportPortalSignInFailure({
            runId: newSignInRunId(),
            sourceId: ctx.sourceId,
            provider: ctx.provider,
            studentExternalId: ctx.studentExternalId,
            adapterVersion: ctx.adapterVersion,
            code: outcome.failure.code,
            detail: outcome.failure.detail,
          });
        }
        params.onManual();
      }
    } finally {
      isRunningAuto.current = false;
    }
  }, [params, promptNewPassword, promptSaveAfterPortalNewPassword]);

  const resolvePasswordPrompt = useCallback(
    (value: string) => {
      passwordPrompt?.resolve(value.trim().length > 0 ? value : null);
      setPasswordPrompt(null);
    },
    [passwordPrompt]
  );

  const cancelPasswordPrompt = useCallback(() => {
    passwordPrompt?.resolve(null);
    setPasswordPrompt(null);
  }, [passwordPrompt]);

  const resolvePortalNewPasswordPrompt = useCallback(
    (value: string) => {
      portalNewPasswordPrompt?.resolve(value.trim().length > 0 ? value : null);
      setPortalNewPasswordPrompt(null);
    },
    [portalNewPasswordPrompt]
  );

  const cancelPortalNewPasswordPrompt = useCallback(() => {
    portalNewPasswordPrompt?.resolve(null);
    setPortalNewPasswordPrompt(null);
  }, [portalNewPasswordPrompt]);

  const openGooglePortalUrl = useCallback(
    (url: string) => {
      setGoogleGuidance(null);
      void params.driver.goto(url);
      params.onManual();
    },
    [params]
  );

  return {
    googleGuidance,
    dismissGooglePanel: () => setGoogleGuidance(null),
    openGooglePortalUrl,
    passwordPrompt,
    resolvePasswordPrompt,
    cancelPasswordPrompt,
    portalNewPasswordPrompt,
    resolvePortalNewPasswordPrompt,
    cancelPortalNewPasswordPrompt,
    tryAutoSignIn,
  };
}
