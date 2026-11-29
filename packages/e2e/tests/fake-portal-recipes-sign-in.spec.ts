/**
 * Playwright: inject the same page-fn sources as the mobile WebView (strict CSP on the fake portal).
 */
import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { PAGE_FN_SOURCES } from '../../scraper-core/src/page-fns/pageFns.generated';
import { SIGN_IN_TABLES } from '../../scraper-core/src/login/signInTables';
import type {
  IFillSignInInput,
  IFillSignInResult,
  ISignInPageState,
} from '../../scraper-core/src/login/signInPageFns';
import type { ISignInTable } from '../../scraper-core/src/login/signInTables';
import { FAKE_PORTAL_SKYWARD_GRADEBOOK_PATH } from '../../scraper-core/src/fixtures/fakePortalM402';
import { fakePortalOrigin } from '../helpers/fakePortalLogin';

const DESCRIBE_SIGN_IN_PAGE = PAGE_FN_SOURCES['login.describeSignInPage'];
const FILL_SIGN_IN_PAGE = PAGE_FN_SOURCES['login.fillSignInPage'];

async function describeSignInPageOn(page: Page, table: ISignInTable): Promise<ISignInPageState> {
  return page.evaluate(
    `(${DESCRIBE_SIGN_IN_PAGE})(${JSON.stringify(table)})`
  ) as Promise<ISignInPageState>;
}

async function fillSignInPageOn(page: Page, input: IFillSignInInput): Promise<IFillSignInResult> {
  return page.evaluate(
    `(${FILL_SIGN_IN_PAGE})(${JSON.stringify(input)})`
  ) as Promise<IFillSignInResult>;
}

async function resetFakePortalSignIn(page: Page): Promise<void> {
  const res = await page.request.post(`${fakePortalOrigin()}/__admin/reset`);
  expect(res.ok()).toBeTruthy();
}

async function postAdminSignIn(page: Page, fields: Record<string, string>): Promise<void> {
  const res = await page.request.post(`${fakePortalOrigin()}/__admin/sign-in`, { form: fields });
  expect(res.ok()).toBeTruthy();
}

function fillInput(
  origin: string,
  table: ISignInTable,
  username: string,
  password: string
): IFillSignInInput {
  return {
    table,
    username,
    password,
    expectedOrigin: origin,
    allowInsecure: true,
  };
}

test.describe('fake portal sign-in page fns @local-only', () => {
  test.describe.configure({ mode: 'serial' });

  test.afterEach(async ({ page }) => {
    await resetFakePortalSignIn(page);
  });

  test('Skyward one step: password-form, fill, gradebook, not-sign-in', async ({ page }) => {
    const origin = fakePortalOrigin();
    const loginUrl = `${origin}/skyward/login?next=${encodeURIComponent(FAKE_PORTAL_SKYWARD_GRADEBOOK_PATH)}&csp=strict`;
    await page.goto(loginUrl, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('[data-testid="input-username"]');

    expect((await describeSignInPageOn(page, SIGN_IN_TABLES.skyward)).kind).toBe('password-form');

    const [fillResult] = await Promise.all([
      fillSignInPageOn(page, fillInput(origin, SIGN_IN_TABLES.skyward, 'demo', 'demo')),
      page.waitForURL(
        new RegExp(FAKE_PORTAL_SKYWARD_GRADEBOOK_PATH.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      ),
    ]);
    expect(fillResult).toEqual({ done: 'pressed-submit' });

    expect((await describeSignInPageOn(page, SIGN_IN_TABLES.skyward)).kind).toBe('not-sign-in');
  });

  test('Aeries two step: username-step, next, password-form, Dashboard', async ({ page }) => {
    const origin = fakePortalOrigin();
    await postAdminSignIn(page, { twoStep: 'on' });
    const loginUrl = `${origin}/fake-aeries/student/LoginParent.aspx?csp=strict`;
    await page.goto(loginUrl, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('[data-testid="input-username"]');

    expect((await describeSignInPageOn(page, SIGN_IN_TABLES.aeries)).kind).toBe('username-step');
    await expect(page.locator('#portalAccountPassword')).toBeHidden();

    const nextResult = await fillSignInPageOn(
      page,
      fillInput(origin, SIGN_IN_TABLES.aeries, 'demo', 'demo')
    );
    expect(nextResult).toEqual({ done: 'pressed-next' });

    await expect
      .poll(async () => (await describeSignInPageOn(page, SIGN_IN_TABLES.aeries)).kind)
      .toBe('password-form');

    const [submitResult] = await Promise.all([
      fillSignInPageOn(page, fillInput(origin, SIGN_IN_TABLES.aeries, 'demo', 'demo')),
      page.waitForURL(/Dashboard\.aspx/),
    ]);
    expect(submitResult).toEqual({ done: 'pressed-submit' });
  });

  test('Changed portal password: wrong then right', async ({ page }) => {
    const origin = fakePortalOrigin();
    await postAdminSignIn(page, { password: 'changed-1' });
    const loginUrl = `${origin}/skyward/login?next=${encodeURIComponent(FAKE_PORTAL_SKYWARD_GRADEBOOK_PATH)}&csp=strict`;
    await page.goto(loginUrl, { waitUntil: 'domcontentloaded' });

    const badFill = await fillSignInPageOn(
      page,
      fillInput(origin, SIGN_IN_TABLES.skyward, 'demo', 'demo')
    );
    expect(badFill).toEqual({ done: 'pressed-submit' });
    await page.waitForURL(/\/skyward\/login/);
    await expect(page.getByTestId('signin-error')).toBeVisible();
    expect((await describeSignInPageOn(page, SIGN_IN_TABLES.skyward)).kind).toBe('password-form');

    const [goodFill] = await Promise.all([
      fillSignInPageOn(page, fillInput(origin, SIGN_IN_TABLES.skyward, 'demo', 'changed-1')),
      page.waitForURL(
        new RegExp(FAKE_PORTAL_SKYWARD_GRADEBOOK_PATH.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      ),
    ]);
    expect(goodFill).toEqual({ done: 'pressed-submit' });
  });

  test('Skyward askCode: code-step then fill refuses asks-for-code', async ({ page }) => {
    const origin = fakePortalOrigin();
    await postAdminSignIn(page, { askCode: 'on' });
    const loginUrl = `${origin}/skyward/login?next=${encodeURIComponent(FAKE_PORTAL_SKYWARD_GRADEBOOK_PATH)}&csp=strict`;
    await page.goto(loginUrl, { waitUntil: 'domcontentloaded' });

    const [passwordFill] = await Promise.all([
      fillSignInPageOn(page, fillInput(origin, SIGN_IN_TABLES.skyward, 'demo', 'demo')),
      page.waitForSelector('[data-testid="input-code"]'),
    ]);
    expect(passwordFill).toEqual({ done: 'pressed-submit' });
    expect((await describeSignInPageOn(page, SIGN_IN_TABLES.skyward)).kind).toBe('code-step');

    const codeFill = await fillSignInPageOn(
      page,
      fillInput(origin, SIGN_IN_TABLES.skyward, 'demo', 'demo')
    );
    expect(codeFill).toEqual({ done: 'refused', refusal: 'asks-for-code' });
  });

  test('Skyward demandNewPassword: new-password then several-password-boxes', async ({ page }) => {
    const origin = fakePortalOrigin();
    await postAdminSignIn(page, { demandNewPassword: 'on' });
    const loginUrl = `${origin}/skyward/login?next=${encodeURIComponent(FAKE_PORTAL_SKYWARD_GRADEBOOK_PATH)}&csp=strict`;
    await page.goto(loginUrl, { waitUntil: 'domcontentloaded' });

    const [passwordFill] = await Promise.all([
      fillSignInPageOn(page, fillInput(origin, SIGN_IN_TABLES.skyward, 'demo', 'demo')),
      page.waitForSelector('[data-testid="input-new-password"]'),
    ]);
    expect(passwordFill).toEqual({ done: 'pressed-submit' });
    expect((await describeSignInPageOn(page, SIGN_IN_TABLES.skyward)).kind).toBe('new-password');

    const newPwFill = await fillSignInPageOn(
      page,
      fillInput(origin, SIGN_IN_TABLES.skyward, 'demo', 'demo')
    );
    expect(newPwFill).toEqual({ done: 'refused', refusal: 'several-password-boxes' });
  });
});
