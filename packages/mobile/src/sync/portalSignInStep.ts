import type { IFillSignInResult, ISignInPageState } from '@scholaracle/scraper-core';
import type { DeviceUnlockResult } from '../credentials/deviceUnlock';
import type { PortalLoginMethod } from '../credentials/portalLoginStore';

export type PortalSignInAction =
  | 'readPortal'
  | 'showPage'
  | 'askUnlock'
  | 'fill'
  | 'askNewPassword'
  | 'forgetAndShow'
  | 'googleStop'
  | 'codeStepShow'
  | 'newPasswordPageShow'
  | 'waitForNavigation';

export interface IProbeDecisionInput {
  readonly fillEnabled: boolean;
  readonly hasStoredPassword: boolean;
  readonly loginMethod: PortalLoginMethod;
  readonly page: ISignInPageState;
}

function isFillableForm(kind: ISignInPageState['kind']): boolean {
  return kind === 'password-form' || kind === 'username-step' || kind === 'unknown-form';
}

function isGoogleSso(page: ISignInPageState): boolean {
  return page.kind === 'other-sign-in' && page.identityProvider === 'google';
}

export function decideAfterProbe(input: IProbeDecisionInput): PortalSignInAction {
  const { page } = input;

  if (page.kind === 'not-sign-in') return 'readPortal';
  if (isGoogleSso(page)) return 'googleStop';
  if (page.kind === 'other-sign-in') return 'showPage';
  if (page.kind === 'code-step') return 'codeStepShow';
  if (page.kind === 'new-password') return 'newPasswordPageShow';

  const mayAutoFill =
    input.fillEnabled &&
    input.hasStoredPassword &&
    input.loginMethod === 'password' &&
    isFillableForm(page.kind);

  if (!mayAutoFill) return 'showPage';
  return 'askUnlock';
}

export function decideAfterUnlock(result: DeviceUnlockResult): PortalSignInAction {
  if (result === 'ok') return 'fill';
  return 'showPage';
}

export function decideAfterFill(input: { readonly fill: IFillSignInResult }): PortalSignInAction {
  if (input.fill.done === 'refused') return 'showPage';
  return 'waitForNavigation';
}

export interface IReprobeDecisionInput {
  readonly page: ISignInPageState;
  readonly wrongPasswordCount: number;
  readonly triedReplacementPassword: boolean;
}

export function decideAfterReprobe(input: IReprobeDecisionInput): PortalSignInAction {
  const { page } = input;

  if (page.kind === 'not-sign-in') return 'readPortal';
  if (isGoogleSso(page)) return 'googleStop';
  if (page.kind === 'other-sign-in') return 'showPage';
  if (page.kind === 'code-step') return 'codeStepShow';
  if (page.kind === 'new-password') return 'newPasswordPageShow';

  if (isFillableForm(page.kind)) {
    if (input.wrongPasswordCount >= 2) return 'forgetAndShow';
    if (input.wrongPasswordCount === 1 && !input.triedReplacementPassword) return 'askNewPassword';
    if (input.wrongPasswordCount >= 1 && input.triedReplacementPassword) return 'forgetAndShow';
    return 'showPage';
  }

  return 'showPage';
}

export function isWrongPasswordStillShowing(page: ISignInPageState): boolean {
  return isFillableForm(page.kind);
}
