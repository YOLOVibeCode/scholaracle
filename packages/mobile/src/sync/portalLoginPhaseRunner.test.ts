import { FakePageDriver } from '@scholaracle/scraper-core';
import type { IDeviceUnlock } from '../credentials/deviceUnlock';
import type { IPortalLogin, IPortalLoginStore } from '../credentials/portalLoginStore';
import { runPortalLoginPhase } from './portalLoginPhaseRunner';

const TOKEN = 'mock-canvas-token-xyz';
const ORIGIN = 'https://district.instructure.com';

const tokenLogin: IPortalLogin = {
  username: 'token',
  password: TOKEN,
  baseUrl: ORIGIN,
  provider: 'canvas',
  loginMethod: 'token',
  fillEnabled: true,
};

function unlockOk(): IDeviceUnlock {
  return {
    canUnlock: async () => true,
    unlock: async () => 'ok',
  };
}

function unusedStore(): IPortalLoginStore {
  return {
    read: async () => tokenLogin,
    save: async () => undefined,
    replacePassword: async () => undefined,
    setFillEnabled: async () => undefined,
    forgetPassword: async () => undefined,
    remove: async () => undefined,
    removeAll: async () => 0,
  };
}

describe('runPortalLoginPhase token', () => {
  it('starts a Canvas session after Face ID and does not put the token in the failure', async () => {
    const driver = new FakePageDriver({ initialUrl: `${ORIGIN}/login/canvas` });
    const evaluate = jest.spyOn(driver, 'evaluate');
    evaluate.mockImplementation(async (fn: (...args: unknown[]) => unknown, ...args: unknown[]) => {
      const name = Function.prototype.toString.call(fn);
      if (name.includes('startCanvasSessionFromToken')) {
        expect(JSON.stringify(args)).toContain(TOKEN);
        return { done: 'ok', sessionUrl: `${ORIGIN}/login/session/abc` };
      }
      if (name.includes('describeSignInPage')) {
        return {
          kind: 'not-sign-in',
          inFrame: false,
          https: true,
          host: 'district.instructure.com',
          visiblePasswordBoxes: 0,
          usernameVisible: false,
        };
      }
      return undefined;
    });
    const outcome = await runPortalLoginPhase({
      driver,
      credential: tokenLogin,
      credentialKey: 'slc_creds_canvas_district.instructure.com',
      store: unusedStore(),
      unlock: unlockOk(),
      onGoogleStop: () => undefined,
      onShowWebView: () => undefined,
      promptNewPassword: async () => null,
      promptSaveAfterPortalNewPassword: async () => null,
      isAborted: () => false,
    });
    expect(outcome).toEqual({ status: 'signed-in' });
    expect(JSON.stringify(outcome)).not.toContain(TOKEN);
  });

  it('reports LOGIN_FAILED without the token when Canvas rejects it', async () => {
    const driver = new FakePageDriver({ initialUrl: `${ORIGIN}/login/canvas` });
    jest.spyOn(driver, 'evaluate').mockResolvedValue({ done: 'refused', refusal: 'rejected' });
    const outcome = await runPortalLoginPhase({
      driver,
      credential: tokenLogin,
      credentialKey: 'slc_creds_canvas_district.instructure.com',
      store: unusedStore(),
      unlock: unlockOk(),
      onGoogleStop: () => undefined,
      onShowWebView: () => undefined,
      promptNewPassword: async () => null,
      promptSaveAfterPortalNewPassword: async () => null,
      isAborted: () => false,
    });
    expect(outcome.status).toBe('manual');
    if (outcome.status !== 'manual') return;
    expect(outcome.failure?.code).toBe('LOGIN_FAILED');
    expect(JSON.stringify(outcome)).not.toContain(TOKEN);
  });
});
