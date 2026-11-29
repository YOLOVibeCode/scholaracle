/**
 * @jest-environment jsdom
 */
import {
  buildFakeCodePage,
  buildFakeNewPasswordPage,
  buildFakeSignInPage,
  FAKE_SIGN_IN_JS,
} from './fakePortalSignIn';
import { installLoginTestLayout, restoreLoginTestLayout } from '../login/loginTestLayout';

describe('buildFakeSignInPage defaults', () => {
  function assertSignInForm(html: string): void {
    expect(html).toContain('data-testid="input-username"');
    expect(html).toContain('data-testid="input-password"');
    expect(html).toContain('data-testid="btn-submit"');
    expect(html).toContain('name="username"');
    expect(html).toContain('name="password"');
    expect(html).toContain('name="next"');
    expect(html).toContain('>Username <');
    expect(html).toContain('>Password <');
    expect(html).not.toContain('data-testid="signin-error"');
  }

  it('skyward keeps headings testids labels and hidden next', () => {
    const html = buildFakeSignInPage({
      portal: 'skyward',
      action: '/skyward/login',
      nextUrl: '/skyward/home',
      twoStep: false,
    });
    expect(html).toContain('<h1>Fake Skyward</h1>');
    expect(html).toContain('id="login"');
    expect(html).toContain('id="password"');
    expect(html).toContain('id="bLogin"');
    assertSignInForm(html);
    expect(html).not.toContain('id="next"');
  });

  it('aeries keeps headings and portal ids', () => {
    const html = buildFakeSignInPage({
      portal: 'aeries',
      action: '/fake-aeries/student/LoginParent.aspx',
      nextUrl: '/fake-aeries/student/Dashboard.aspx',
      twoStep: false,
    });
    expect(html).toContain('<h1>Fake Aeries</h1>');
    expect(html).toContain('id="portalAccountUsername"');
    expect(html).toContain('id="portalAccountPassword"');
    expect(html).toContain('id="LoginButton"');
    assertSignInForm(html);
  });

  it('shows error line only when error is set', () => {
    const withErr = buildFakeSignInPage({
      portal: 'skyward',
      action: '/skyward/login',
      nextUrl: '/n',
      twoStep: false,
      error: 'Bad login',
    });
    expect(withErr).toContain('data-testid="signin-error"');
    expect(withErr).toContain('Bad login');
    const plain = buildFakeSignInPage({
      portal: 'skyward',
      action: '/skyward/login',
      nextUrl: '/n',
      twoStep: false,
    });
    expect(plain).not.toContain('data-testid="signin-error"');
  });

  it('two-step aeries hides password section and loads script', () => {
    const html = buildFakeSignInPage({
      portal: 'aeries',
      action: '/fake-aeries/student/LoginParent.aspx',
      nextUrl: '/dash',
      twoStep: true,
    });
    expect(html).toContain('id="next"');
    expect(html).toContain('type="button"');
    expect(html).toContain('/static/fake-sign-in.js');
    expect(html).toContain('id="slc-fp-password-section" style="display:none"');
  });

  it('two-step is ignored for skyward', () => {
    const html = buildFakeSignInPage({
      portal: 'skyward',
      action: '/skyward/login',
      nextUrl: '/n',
      twoStep: true,
    });
    expect(html).not.toContain('id="next"');
    expect(html).not.toContain('fake-sign-in.js');
  });
});

describe('FAKE_SIGN_IN_JS two-step reveal', () => {
  beforeAll(() => installLoginTestLayout());
  afterAll(() => restoreLoginTestLayout());

  it('reveals password section after Next is clicked', () => {
    document.documentElement.innerHTML = buildFakeSignInPage({
      portal: 'aeries',
      action: '/fake-aeries/student/LoginParent.aspx',
      nextUrl: '/dash',
      twoStep: true,
    });
    const section = document.getElementById('slc-fp-password-section');
    expect(section).not.toBeNull();
    expect(section?.style.display).toBe('none');
    const script = document.createElement('script');
    script.textContent = FAKE_SIGN_IN_JS;
    document.body.appendChild(script);
    document.getElementById('next')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(section?.style.display).not.toBe('none');
  });
});

describe('buildFakeCodePage', () => {
  it('includes securityCode id and testid', () => {
    const html = buildFakeCodePage({ action: '/skyward/login', nextUrl: '/home' });
    expect(html).toContain('id="securityCode"');
    expect(html).toContain('data-testid="input-code"');
    expect(html).toContain('name="step" value="code"');
  });
});

describe('buildFakeNewPasswordPage', () => {
  it('includes two password testids', () => {
    const html = buildFakeNewPasswordPage({ action: '/skyward/login', nextUrl: '/home' });
    expect(html).toContain('data-testid="input-new-password"');
    expect(html).toContain('data-testid="input-confirm-password"');
    expect(html).toContain('name="step" value="new-password"');
  });
});
