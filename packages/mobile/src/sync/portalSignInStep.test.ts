import type { IFillSignInResult, ISignInPageState } from '@scholaracle/scraper-core';
import {
  decideAfterFill,
  decideAfterProbe,
  decideAfterReprobe,
  decideAfterUnlock,
  type PortalSignInAction,
} from './portalSignInStep';

const page = (overrides: Partial<ISignInPageState> = {}): ISignInPageState => ({
  kind: 'password-form',
  inFrame: false,
  https: true,
  host: 'school.example.com',
  visiblePasswordBoxes: 1,
  usernameVisible: true,
  ...overrides,
});

const fillOk = (done: IFillSignInResult['done'] = 'pressed-submit'): IFillSignInResult => ({
  done,
});

describe('portalSignInStep decision table', () => {
  describe('after probe', () => {
    it('session still open → readPortal', () => {
      expect(
        decideAfterProbe({
          fillEnabled: true,
          hasStoredPassword: true,
          loginMethod: 'password',
          page: page({ kind: 'not-sign-in' }),
        })
      ).toBe<PortalSignInAction>('readPortal');
    });

    it('Google / SSO page → googleStop', () => {
      expect(
        decideAfterProbe({
          fillEnabled: true,
          hasStoredPassword: true,
          loginMethod: 'password',
          page: page({ kind: 'other-sign-in', identityProvider: 'google' }),
        })
      ).toBe('googleStop');
    });

    it('Microsoft, Clever and ClassLink pages → showPage (manual WebView sign-in)', () => {
      for (const identityProvider of ['microsoft', 'clever', 'classlink'] as const) {
        expect(
          decideAfterProbe({
            fillEnabled: true,
            hasStoredPassword: true,
            loginMethod: 'password',
            page: page({ kind: 'other-sign-in', identityProvider }),
          })
        ).toBe('showPage');
      }
    });

    it('code step → codeStepShow', () => {
      expect(
        decideAfterProbe({
          fillEnabled: true,
          hasStoredPassword: true,
          loginMethod: 'password',
          page: page({ kind: 'code-step' }),
        })
      ).toBe('codeStepShow');
    });

    it('portal choose-new-password page → newPasswordPageShow', () => {
      expect(
        decideAfterProbe({
          fillEnabled: true,
          hasStoredPassword: true,
          loginMethod: 'password',
          page: page({ kind: 'new-password' }),
        })
      ).toBe('newPasswordPageShow');
    });

    it('fill off → showPage', () => {
      expect(
        decideAfterProbe({
          fillEnabled: false,
          hasStoredPassword: true,
          loginMethod: 'password',
          page: page({ kind: 'password-form' }),
        })
      ).toBe('showPage');
    });

    it('no saved password → showPage even when fill is on', () => {
      expect(
        decideAfterProbe({
          fillEnabled: true,
          hasStoredPassword: false,
          loginMethod: 'password',
          page: page({ kind: 'password-form' }),
        })
      ).toBe('showPage');
    });

    it('other login method → showPage', () => {
      expect(
        decideAfterProbe({
          fillEnabled: true,
          hasStoredPassword: true,
          loginMethod: 'other',
          page: page({ kind: 'password-form' }),
        })
      ).toBe('showPage');
    });

    it('sign-in form with fill on → askUnlock', () => {
      expect(
        decideAfterProbe({
          fillEnabled: true,
          hasStoredPassword: true,
          loginMethod: 'password',
          page: page({ kind: 'password-form' }),
        })
      ).toBe('askUnlock');
    });

    it('two-step username → askUnlock when fill on', () => {
      expect(
        decideAfterProbe({
          fillEnabled: true,
          hasStoredPassword: true,
          loginMethod: 'password',
          page: page({ kind: 'username-step' }),
        })
      ).toBe('askUnlock');
    });
  });

  describe('after unlock', () => {
    it('Face ID declined → showPage', () => {
      expect(decideAfterUnlock('declined')).toBe('showPage');
    });

    it('Face ID ok → fill', () => {
      expect(decideAfterUnlock('ok')).toBe('fill');
    });

    it('unavailable → showPage', () => {
      expect(decideAfterUnlock('unavailable')).toBe('showPage');
    });
  });

  describe('after fill', () => {
    it('refused fill → showPage', () => {
      expect(
        decideAfterFill({
          fill: { done: 'refused', refusal: 'wrong-address' },
        })
      ).toBe('showPage');
    });

    it('pressed submit → waitForNavigation (orchestrator)', () => {
      expect(
        decideAfterFill({
          fill: fillOk('pressed-submit'),
        })
      ).toBe('waitForNavigation');
    });
  });

  describe('after reprobe following fill', () => {
    it('signed in → readPortal', () => {
      expect(
        decideAfterReprobe({
          page: page({ kind: 'not-sign-in' }),
          wrongPasswordCount: 0,
          triedReplacementPassword: false,
        })
      ).toBe('readPortal');
    });

    it('wrong password once → askNewPassword', () => {
      expect(
        decideAfterReprobe({
          page: page({ kind: 'password-form' }),
          wrongPasswordCount: 1,
          triedReplacementPassword: false,
        })
      ).toBe('askNewPassword');
    });

    it('wrong password twice → forgetAndShow', () => {
      expect(
        decideAfterReprobe({
          page: page({ kind: 'password-form' }),
          wrongPasswordCount: 2,
          triedReplacementPassword: true,
        })
      ).toBe('forgetAndShow');
    });

    it('code step after fill → codeStepShow', () => {
      expect(
        decideAfterReprobe({
          page: page({ kind: 'code-step' }),
          wrongPasswordCount: 0,
          triedReplacementPassword: false,
        })
      ).toBe('codeStepShow');
    });
  });
});
