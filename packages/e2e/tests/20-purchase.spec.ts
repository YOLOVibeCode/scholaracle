import { createHmac } from 'node:crypto';
import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import { RegisterPage } from '../pages/register.page';
import { generateUniqueEmail } from '../fixtures/test-data';
import { resolveBackendApiBase } from '../fixtures/api-base';
import { FAKE_STORE } from '../fake-store/settings';

/**
 * Buying a plan on the website, against the fake Noctusoft store (fake-store/README.md).
 *
 * The fake store checks the buy link and signs its events the way the real store does, so
 * these tests cover the whole path: link, payment page, signed event, plan, limits, cancel.
 * Refunds are left out: what a refund does to a plan is not decided yet.
 *
 * Local runs only. A deployed server sells through the real store.
 */

const API = resolveBackendApiBase();
const PASSWORD = 'PurchaseE2E123!';

interface IBuyer {
  readonly email: string;
  readonly token: string;
}

interface IDelivery {
  readonly type: string;
  readonly status: number | string;
}

interface IStoreSubscription {
  readonly status: string;
  readonly planKey: string;
  readonly cancelAtPeriodEnd: boolean;
}

/** Sign a new parent up through the website and read the sign-in the browser holds. */
async function signUpParent(page: Page): Promise<IBuyer> {
  const email = generateUniqueEmail('buyer');
  const registerPage = new RegisterPage(page);
  await registerPage.goto();
  await registerPage.register(email, 'Purchase Test Parent', PASSWORD);
  const token = await page.evaluate(() => localStorage.getItem('auth_token'));
  expect(token, 'the browser holds a sign-in after registering').toBeTruthy();
  return { email, token: token as string };
}

const asBuyer = (buyer: IBuyer): { Authorization: string; Origin: string } => ({
  Authorization: `Bearer ${buyer.token}`,
  Origin: 'http://localhost:2800',
});

/** Open the billing page, pick a plan and go to the store's payment page. */
async function goToStore(page: Page, plan: 'starter' | 'premium' | 'family'): Promise<void> {
  await page.goto('/dashboard/billing');
  await expect(page.getByTestId('upgrade-plan-picker')).toBeVisible();
  await page.getByTestId(`plan-option-${plan}`).click();
  await page.getByTestId('button-upgrade-selected-plan').click();
  await page.waitForURL(`${FAKE_STORE.url}/pay/**`);
  await expect(page.getByTestId('fake-store-pay')).toBeVisible();
}

/** Pay on the store's page and come back to the billing page. */
async function payAtStore(page: Page): Promise<void> {
  await page.getByTestId('fake-store-pay').click();
  await page.waitForURL(/\/dashboard\/billing/);
}

async function buyFamily(page: Page): Promise<IBuyer> {
  const buyer = await signUpParent(page);
  await goToStore(page, 'family');
  await payAtStore(page);
  await expect(page.getByTestId('current-plan')).toHaveText('Family', { timeout: 20_000 });
  return buyer;
}

async function deliveriesFor(request: APIRequestContext, email: string): Promise<IDelivery[]> {
  const res = await request.get(
    `${FAKE_STORE.url}/__admin/deliveries?email=${encodeURIComponent(email)}`
  );
  expect(res.ok()).toBe(true);
  return ((await res.json()) as { deliveries: IDelivery[] }).deliveries;
}

async function storeSubscriptionsFor(
  request: APIRequestContext,
  email: string
): Promise<IStoreSubscription[]> {
  const res = await request.get(
    `${FAKE_STORE.url}/__admin/subscriptions?email=${encodeURIComponent(email)}`
  );
  expect(res.ok()).toBe(true);
  return ((await res.json()) as { subscriptions: IStoreSubscription[] }).subscriptions;
}

async function checkoutState(request: APIRequestContext, buyer: IBuyer): Promise<string> {
  const res = await request.get(`${API}/billing/checkout/status`, { headers: asBuyer(buyer) });
  expect(res.ok()).toBe(true);
  return ((await res.json()) as { state: string }).state;
}

test.describe('Buying a plan through the store @local-only', () => {
  test.beforeAll(async ({ request }) => {
    // A local stack someone started by hand may not point at the fake store. CI starts its own,
    // so there a missing store is a failure, not a skip.
    const store = await request.get(`${FAKE_STORE.url}/`).catch(() => null);
    const billing = await request.get(`${API}/billing/checkout/status`).catch(() => null);
    // Holding store keys is not enough: a server sells only when its selling switch is on.
    const selling = await request.get(`${API}/billing/status`).catch(() => null);
    const isSelling =
      selling?.ok() === true &&
      ((await selling.json()) as { checkoutOpen?: boolean }).checkoutOpen === true;
    const isReady = store?.ok() === true && billing?.status() === 401 && isSelling;
    if (process.env.CI) {
      expect(isReady, 'the fake store is up and the local API sells through it').toBe(true);
    }
    test.skip(
      !isReady,
      'The local API was not started with the fake store settings (see fake-store/README.md).'
    );
  });

  test('PUR-001: a new parent buys Family, sees the payment received and the plan on, and the student limit follows', async ({
    page,
    request,
  }) => {
    const buyer = await signUpParent(page);

    await test.step('the free plan stops at one student', async () => {
      const first = await request.post(`${API}/students`, {
        headers: asBuyer(buyer),
        data: { name: 'First Student', grade: 7 },
      });
      expect(first.status()).toBeLessThan(300);
      const second = await request.post(`${API}/students`, {
        headers: asBuyer(buyer),
        data: { name: 'Second Student', grade: 9 },
      });
      expect(second.status()).toBe(403);
      expect(((await second.json()) as { code?: string }).code).toBe('PLAN_LIMIT_REACHED');
    });

    await test.step('the store shows the plan and the price the buyer picked', async () => {
      await goToStore(page, 'family');
      await expect(page.getByTestId('fake-store-item')).toContainText('Family (monthly)');
      await expect(page.getByTestId('fake-store-price')).toHaveText('$49.99');
      await expect(page.getByTestId('fake-store-buyer')).toHaveText(buyer.email);
    });

    await test.step('back on the billing page the payment is received and the plan is on', async () => {
      await payAtStore(page);
      await expect(page.getByTestId('billing-toast')).toContainText(
        'Payment received. Your Family plan is active.',
        { timeout: 20_000 }
      );
      await expect(page.getByTestId('current-plan')).toHaveText('Family');
      await expect(page.getByTestId('plan-status')).toHaveText('active');
      await expect(page.getByTestId('current-plan-card')).toContainText('Renews on');
      await expect(page.getByTestId('checkout-return')).toHaveCount(0);
      // The return marker is gone, so a reload does not ask again.
      await expect(page).toHaveURL(/\/dashboard\/billing$/);
    });

    await test.step('the store delivered every event and the API accepted each one', async () => {
      const deliveries = await deliveriesFor(request, buyer.email);
      expect(deliveries.map((d) => d.type)).toEqual([
        'wallet.method_added',
        'subscription.started',
        'checkout.completed',
        'subscription.changed',
      ]);
      expect(deliveries.map((d) => d.status)).toEqual([200, 200, 200, 200]);
    });

    await test.step('the plan allows five students and the payment is on record', async () => {
      const sub = await request.get(`${API}/billing/subscription`, { headers: asBuyer(buyer) });
      const view = (
        (await sub.json()) as {
          subscription: { plan: string; maxStudents: number; billingCycle: string };
        }
      ).subscription;
      expect(view.plan).toBe('family');
      expect(view.billingCycle).toBe('monthly');
      expect(view.maxStudents).toBe(5);

      const second = await request.post(`${API}/students`, {
        headers: asBuyer(buyer),
        data: { name: 'Second Student', grade: 9 },
      });
      expect(second.status()).toBeLessThan(300);

      const invoices = await request.get(`${API}/billing/invoices`, { headers: asBuyer(buyer) });
      const list = ((await invoices.json()) as { invoices: { amount: number; status: string }[] })
        .invoices;
      expect(list).toHaveLength(1);
      expect(list[0]?.amount).toBe(49.99);
    });
  });

  test('PUR-002: a parent with a running plan is refused a second checkout', async ({
    page,
    request,
  }) => {
    const buyer = await buyFamily(page);

    const again = await request.post(`${API}/billing/checkout`, {
      headers: asBuyer(buyer),
      data: { plan: 'premium', billingCycle: 'monthly' },
    });
    expect(again.status()).toBe(409);
    expect(((await again.json()) as { url?: string }).url).toBeUndefined();

    // The page offers a plan switch, not another purchase.
    await page.reload();
    await expect(page.getByTestId('button-request-plan-switch')).toBeVisible();
    await expect(page.getByTestId('button-upgrade-selected-plan')).toHaveCount(0);

    // The store was not asked to sell again: it holds one subscription.
    expect(await storeSubscriptionsFor(request, buyer.email)).toHaveLength(1);
  });

  test('PUR-003: cancelling keeps the plan until the period ends and says when', async ({
    page,
    request,
  }) => {
    const buyer = await buyFamily(page);

    await page.getByTestId('button-cancel-subscription').click();
    await page.getByTestId('button-confirm-cancel').click();

    await expect(page.getByTestId('current-plan-card')).toContainText('Cancels on');
    await expect(page.getByTestId('current-plan')).toHaveText('Family');
    await expect(page.getByTestId('button-cancel-subscription')).toHaveCount(0);

    const held = await storeSubscriptionsFor(request, buyer.email);
    expect(held).toHaveLength(1);
    expect(held[0]?.cancelAtPeriodEnd).toBe(true);
    expect(held[0]?.status).toBe('active');

    // Still a paid plan, so still no second purchase, and it survives a reload.
    const again = await request.post(`${API}/billing/checkout`, {
      headers: asBuyer(buyer),
      data: { plan: 'family', billingCycle: 'monthly' },
    });
    expect(again.status()).toBe(409);
    await page.reload();
    await expect(page.getByTestId('current-plan-card')).toContainText('Cancels on');
  });

  test('PUR-004: a buyer who presses Back is told no payment came through and can pick a plan again', async ({
    page,
    request,
  }) => {
    const buyer = await signUpParent(page);
    await goToStore(page, 'starter');

    await page.getByTestId('fake-store-back').click();
    await page.waitForURL(/\/dashboard\/billing/);

    // The return address is the same as for a buyer who paid, so the page checks first.
    const card = page.getByTestId('checkout-return');
    await expect(card).toHaveAttribute('data-phase', 'checking');
    await expect(page.getByTestId('upgrade-plan-picker')).toHaveCount(0);

    await expect(card).toHaveAttribute('data-phase', 'not_paid', { timeout: 30_000 });
    await expect(card).toContainText('No payment came through');
    await expect(page.getByTestId('current-plan')).toHaveText('Free');
    await expect(page).toHaveURL(/\/dashboard\/billing$/);

    expect(await checkoutState(request, buyer)).toBe('none');
    expect(await storeSubscriptionsFor(request, buyer.email)).toHaveLength(0);
    expect(await deliveriesFor(request, buyer.email)).toHaveLength(0);

    // The buyer can pick a plan again, and the store opens a payment page again.
    await expect(page.getByTestId('upgrade-plan-picker')).toBeVisible();
    await page.getByTestId('plan-option-starter').click();
    await page.getByTestId('button-upgrade-selected-plan').click();
    await page.waitForURL(`${FAKE_STORE.url}/pay/**`);
    await expect(page.getByTestId('fake-store-item')).toContainText('Starter (monthly)');
  });

  test('PUR-005: while the store has the payment and its event has not arrived, the buyer is told it was received and is not sold a second plan', async ({
    page,
    request,
  }) => {
    const buyer = await signUpParent(page);
    const hold = await request.post(`${FAKE_STORE.url}/__admin/delivery`, {
      data: { email: buyer.email, mode: 'hold' },
    });
    expect(hold.ok()).toBe(true);

    await goToStore(page, 'family');
    await payAtStore(page);

    const card = page.getByTestId('checkout-return');
    await expect(card).toHaveAttribute('data-phase', 'confirming', { timeout: 20_000 });
    await expect(card).toContainText('Payment received');
    await expect(page.getByTestId('upgrade-plan-picker')).toHaveCount(0);
    await expect(page.getByTestId('current-plan')).toHaveText('Free');

    expect(await checkoutState(request, buyer)).toBe('confirming');
    const again = await request.post(`${API}/billing/checkout`, {
      headers: asBuyer(buyer),
      data: { plan: 'family', billingCycle: 'monthly' },
    });
    expect(again.status()).toBe(409);
    const refusal = (await again.json()) as { code?: string; url?: string };
    expect(refusal.code).toBe('CHECKOUT_ALREADY_PAID');
    expect(refusal.url).toBeUndefined();

    // The events arrive; the page turns the plan on by itself.
    const release = await request.post(`${FAKE_STORE.url}/__admin/release`, {
      data: { email: buyer.email },
    });
    expect(release.ok()).toBe(true);
    const released = ((await release.json()) as { released: IDelivery[] }).released;
    expect(released.map((d) => d.status)).toEqual([200, 200, 200, 200]);

    await expect(page.getByTestId('billing-toast')).toContainText(
      'Payment received. Your Family plan is active.',
      { timeout: 20_000 }
    );
    await expect(page.getByTestId('current-plan')).toHaveText('Family');
    expect(await storeSubscriptionsFor(request, buyer.email)).toHaveLength(1);
  });

  test('PUR-006: the store refuses a buy link that was changed or has expired', async ({
    page,
    request,
  }) => {
    const buyer = await signUpParent(page);
    const res = await request.post(`${API}/billing/checkout`, {
      headers: asBuyer(buyer),
      data: { plan: 'starter', billingCycle: 'annual' },
    });
    expect(res.ok()).toBe(true);
    const link = new URL(((await res.json()) as { url: string }).url);
    expect(link.origin).toBe(FAKE_STORE.url);
    // The link names the plan by its catalog key and returns to this site's billing page.
    expect(link.pathname).toBe(`/buy/${FAKE_STORE.alias}/starter-annual`);
    expect(link.searchParams.get('return')).toBe(
      'http://localhost:2800/dashboard/billing?checkout=return'
    );

    const open = async (url: URL): Promise<number> =>
      (await request.get(url.toString(), { maxRedirects: 0 })).status();

    expect(await open(link)).toBe(303);

    const otherReturn = new URL(link);
    otherReturn.searchParams.set('return', 'http://localhost:2800/dashboard/billing?checkout=paid');
    expect(await open(otherReturn)).toBe(403);

    const otherBuyer = new URL(link);
    otherBuyer.searchParams.set('email', 'someone.else@example.com');
    expect(await open(otherBuyer)).toBe(403);

    const otherPlan = new URL(link);
    otherPlan.pathname = `/buy/${FAKE_STORE.alias}/family-annual`;
    expect(await open(otherPlan)).toBe(403);

    // A link the store's own way of signing would accept, but past its time.
    const expired = new URL(link);
    const exp = String(Math.floor(Date.now() / 1000) - 60);
    const parts = [
      'buy-link-v1',
      FAKE_STORE.alias,
      'starter-annual',
      link.searchParams.get('user') ?? '',
      link.searchParams.get('email') ?? '',
      link.searchParams.get('return') ?? '',
      1,
      exp,
      link.searchParams.get('nonce') ?? '',
    ];
    expired.searchParams.set('exp', exp);
    expired.searchParams.set(
      'sig',
      createHmac('sha256', FAKE_STORE.signingValue).update(parts.join('|')).digest('hex')
    );
    expect(await open(expired)).toBe(410);
  });
});
