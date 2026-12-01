import {
  canvasObserverPairingSettingsUrl,
  canvasPairingHaveCodeHint,
  canvasPairingSafariHint,
  canvasParentAccountHint,
  canvasPasswordLoginUrl,
  portalOrigin,
  portalSignInStartUrl,
} from './portalSignInStartUrl';

describe('portalSignInStartUrl', () => {
  const canvas = 'https://district.instructure.com';

  it('strips a path from the origin', () => {
    expect(portalOrigin('https://district.instructure.com/login')).toBe(canvas);
  });

  it('points Canvas password sign-in at /login/canvas', () => {
    expect(
      portalSignInStartUrl({
        provider: 'canvas',
        baseUrl: canvas,
        loginMethod: 'password',
      })
    ).toBe(`${canvas}/login/canvas`);
  });

  it('points Canvas token sign-in at /login/canvas so session_token is same-origin', () => {
    expect(
      portalSignInStartUrl({
        provider: 'canvas',
        baseUrl: `${canvas}/`,
        loginMethod: 'token',
      })
    ).toBe(`${canvas}/login/canvas`);
  });

  it('keeps the portal root for Canvas SSO / another-way logins', () => {
    expect(
      portalSignInStartUrl({
        provider: 'canvas',
        baseUrl: canvas,
        loginMethod: 'other',
      })
    ).toBe(canvas);
  });

  it('does not rewrite Skyward or Aeries URLs', () => {
    expect(
      portalSignInStartUrl({
        provider: 'skyward',
        baseUrl: 'https://skyward.example.com/qmlativ',
        loginMethod: 'password',
      })
    ).toBe('https://skyward.example.com/qmlativ');
  });

  it('names the parent form in the Connect hint', () => {
    expect(canvasPasswordLoginUrl(canvas)).toBe(`${canvas}/login/canvas`);
    expect(canvasParentAccountHint(canvas)).toContain(`${canvas}/login/canvas`);
    expect(canvasParentAccountHint(canvas)).toContain('pairing code');
  });

  it('sends Pair with Observer to Safari on student Settings, not the in-app browser', () => {
    expect(canvasObserverPairingSettingsUrl(`${canvas}/login`)).toBe(`${canvas}/profile/settings`);
    expect(canvasPairingSafariHint()).toMatch(/Safari/i);
    expect(canvasPairingSafariHint()).toMatch(/Pair with Observer/);
    expect(canvasPairingSafariHint()).toMatch(/does not ask you for the code/i);
  });

  it('sends parent sign-up to /login/canvas and never asks for the pairing code itself', () => {
    expect(canvasPairingHaveCodeHint(canvas)).toContain(`${canvas}/login/canvas`);
    expect(canvasPairingHaveCodeHint(canvas)).toMatch(/Parent of a Canvas User/);
    expect(canvasPairingHaveCodeHint(canvas)).toMatch(/parent email and password/i);
    expect(canvasPairingHaveCodeHint(canvas)).toMatch(/Canvas asks for the code/i);
  });
});
