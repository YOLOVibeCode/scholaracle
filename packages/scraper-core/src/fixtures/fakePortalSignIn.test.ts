import {
  applyFakeSignInAdmin,
  createFakeSignInState,
  decideFakeSignIn,
  FAKE_SIGN_IN_CODE,
  FAKE_SIGN_IN_DEFAULT_PASSWORD,
  FAKE_SIGN_IN_USERNAME,
  resetFakeSignInState,
  toFakeSignInPublicState,
} from './fakePortalSignIn';

describe('createFakeSignInState', () => {
  it('starts with demo password and all flags off', () => {
    const s = createFakeSignInState();
    expect(s.password).toBe(FAKE_SIGN_IN_DEFAULT_PASSWORD);
    expect(s.twoStep).toBe(false);
    expect(s.askCode).toBe(false);
    expect(s.demandNewPassword).toBe(false);
  });
});

describe('toFakeSignInPublicState', () => {
  it('never includes password', () => {
    const s = createFakeSignInState();
    s.password = 'secret-value';
    expect(toFakeSignInPublicState(s)).toEqual({
      twoStep: false,
      askCode: false,
      demandNewPassword: false,
    });
    expect(JSON.stringify(toFakeSignInPublicState(s))).not.toContain('secret');
  });
});

describe('applyFakeSignInAdmin', () => {
  it('sets password when non-empty', () => {
    const s = createFakeSignInState();
    const pub = applyFakeSignInAdmin(s, { password: 'changed-1' });
    expect(s.password).toBe('changed-1');
    expect(pub).toEqual({ twoStep: false, askCode: false, demandNewPassword: false });
  });

  it('ignores empty password', () => {
    const s = createFakeSignInState();
    applyFakeSignInAdmin(s, { password: '' });
    expect(s.password).toBe(FAKE_SIGN_IN_DEFAULT_PASSWORD);
  });

  it('toggles twoStep askCode demandNewPassword', () => {
    const s = createFakeSignInState();
    applyFakeSignInAdmin(s, { twoStep: 'on', askCode: 'on', demandNewPassword: 'on' });
    expect(s.twoStep).toBe(true);
    expect(s.askCode).toBe(true);
    expect(s.demandNewPassword).toBe(true);
    applyFakeSignInAdmin(s, { twoStep: 'off', askCode: 'off', demandNewPassword: 'off' });
    expect(s.twoStep).toBe(false);
    expect(s.askCode).toBe(false);
    expect(s.demandNewPassword).toBe(false);
  });

  it('ignores unknown fields', () => {
    const s = createFakeSignInState();
    const before = { ...s };
    applyFakeSignInAdmin(s, { foo: 'bar', twoStep: 'maybe' });
    expect(s).toEqual(before);
  });
});

describe('resetFakeSignInState', () => {
  it('restores defaults', () => {
    const s = createFakeSignInState();
    s.password = 'x';
    s.twoStep = true;
    s.askCode = true;
    s.demandNewPassword = true;
    resetFakeSignInState(s);
    expect(s.password).toBe(FAKE_SIGN_IN_DEFAULT_PASSWORD);
    expect(s.twoStep).toBe(false);
    expect(s.askCode).toBe(false);
    expect(s.demandNewPassword).toBe(false);
  });
});

describe('decideFakeSignIn password step', () => {
  const goodForm = { username: FAKE_SIGN_IN_USERNAME, password: FAKE_SIGN_IN_DEFAULT_PASSWORD };

  it('refuses wrong username or password', () => {
    const s = createFakeSignInState();
    expect(decideFakeSignIn(s, 'password', { username: 'x', password: 'demo' }).kind).toBe(
      'refused'
    );
    expect(decideFakeSignIn(s, 'password', { username: 'demo', password: 'wrong' }).kind).toBe(
      'refused'
    );
    const refused = decideFakeSignIn(s, 'password', { username: 'demo', password: 'wrong' });
    if (refused.kind === 'refused') {
      expect(refused.show).toBe('password');
      expect(refused.error.length).toBeGreaterThan(0);
    }
  });

  it('signed-in when no askCode or demandNewPassword', () => {
    const s = createFakeSignInState();
    expect(decideFakeSignIn(s, 'password', goodForm)).toEqual({ kind: 'signed-in' });
  });

  it('ask-code when askCode is on', () => {
    const s = createFakeSignInState();
    s.askCode = true;
    expect(decideFakeSignIn(s, 'password', goodForm)).toEqual({ kind: 'ask-code' });
  });

  it('ask-new-password when demandNewPassword is on', () => {
    const s = createFakeSignInState();
    s.demandNewPassword = true;
    expect(decideFakeSignIn(s, 'password', goodForm)).toEqual({ kind: 'ask-new-password' });
  });

  it('ask-code before ask-new-password when both on', () => {
    const s = createFakeSignInState();
    s.askCode = true;
    s.demandNewPassword = true;
    expect(decideFakeSignIn(s, 'password', goodForm)).toEqual({ kind: 'ask-code' });
  });
});

describe('decideFakeSignIn code step', () => {
  it('refuses wrong code', () => {
    const s = createFakeSignInState();
    const r = decideFakeSignIn(s, 'code', { securityCode: '000000' });
    expect(r).toEqual({
      kind: 'refused',
      show: 'code',
      error: 'Invalid security code.',
    });
  });

  it('signed-in on good code', () => {
    const s = createFakeSignInState();
    expect(decideFakeSignIn(s, 'code', { securityCode: FAKE_SIGN_IN_CODE })).toEqual({
      kind: 'signed-in',
    });
  });

  it('ask-new-password after good code when demandNewPassword', () => {
    const s = createFakeSignInState();
    s.demandNewPassword = true;
    expect(decideFakeSignIn(s, 'code', { securityCode: FAKE_SIGN_IN_CODE })).toEqual({
      kind: 'ask-new-password',
    });
  });
});

describe('decideFakeSignIn new-password step', () => {
  it('refuses mismatch or empty', () => {
    const s = createFakeSignInState();
    expect(decideFakeSignIn(s, 'new-password', { newPassword: '', confirmPassword: '' }).kind).toBe(
      'refused'
    );
    expect(
      decideFakeSignIn(s, 'new-password', { newPassword: 'a', confirmPassword: 'b' }).kind
    ).toBe('refused');
  });

  it('updates password and clears demandNewPassword on success', () => {
    const s = createFakeSignInState();
    s.demandNewPassword = true;
    expect(
      decideFakeSignIn(s, 'new-password', { newPassword: 'fresh-9', confirmPassword: 'fresh-9' })
    ).toEqual({
      kind: 'signed-in',
    });
    expect(s.password).toBe('fresh-9');
    expect(s.demandNewPassword).toBe(false);
    expect(
      decideFakeSignIn(s, 'password', { username: FAKE_SIGN_IN_USERNAME, password: 'demo' }).kind
    ).toBe('refused');
    expect(
      decideFakeSignIn(s, 'password', { username: FAKE_SIGN_IN_USERNAME, password: 'fresh-9' }).kind
    ).toBe('signed-in');
  });
});
