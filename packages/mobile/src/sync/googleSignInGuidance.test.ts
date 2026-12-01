import { googleSignInGuidance } from './googleSignInGuidance';

const page = {
  kind: 'other-sign-in' as const,
  identityProvider: 'google' as const,
  inFrame: false,
  https: true,
  host: 'accounts.google.com',
  visiblePasswordBoxes: 1,
  usernameVisible: true,
};

describe('googleSignInGuidance', () => {
  it('opens Canvas at /login/canvas so the parent form is shown', () => {
    const guidance = googleSignInGuidance('canvas', 'https://district.instructure.com', page);
    expect(guidance.openPortalUrl).toBe('https://district.instructure.com/login/canvas');
    expect(guidance.body).toMatch(/parent email and password/i);
  });
});
