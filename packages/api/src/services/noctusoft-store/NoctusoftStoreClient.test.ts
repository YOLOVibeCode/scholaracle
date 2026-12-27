import { ExternalServiceError } from '@scholaracle/contracts';
import { createHmac } from 'node:crypto';
import { NoctusoftStoreClient } from './NoctusoftStoreClient';

describe('NoctusoftStoreClient', () => {
  const config = {
    baseUrl: 'https://store.noctusoft.com',
    apiKey: 'nsk_test_billing',
    webhookSecret: 'whsec',
    storeAlias: 'scholarmancy',
    storeMode: 'test' as const,
  };

  function jsonResponse(status: number, body: unknown): Response {
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  }

  function lastCall(fetchMock: jest.Mock): { url: string; init: RequestInit } {
    const [url, init] = fetchMock.mock.calls[fetchMock.mock.calls.length - 1] as [
      string,
      RequestInit,
    ];
    return { url, init };
  }

  it('mints a signed /buy/:store/:key URL that names the plan by its catalog key', async () => {
    const fetchMock = jest.fn();
    const client = new NoctusoftStoreClient(config, fetchMock);
    const result = await client.createCheckout({
      userId: 'user-1',
      email: 'parent@example.com',
      plan: 'starter',
      billingCycle: 'monthly',
      returnUrl: 'https://app.example/dashboard/billing?checkout=return',
    });

    expect(result.url).toMatch(
      /^https:\/\/store\.noctusoft\.com\/buy\/scholarmancy\/starter-monthly\?/
    );
    expect(new URL(result.url).searchParams.get('return')).toBe(
      'https://app.example/dashboard/billing?checkout=return'
    );
    expect(result.url).toContain('user=user-1');
    expect(result.url).toContain('sig=');
    expect(result.sessionId).toMatch(/^buy:/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('signs the link the way the store checks it', async () => {
    const client = new NoctusoftStoreClient(
      { ...config, storeAlias: 'scholarmancy-uat' },
      jest.fn()
    );
    const result = await client.createCheckout({
      userId: 'user-1',
      email: 'parent@example.com',
      plan: 'family',
      billingCycle: 'annual',
      returnUrl: 'https://app.example/dashboard/billing?checkout=return',
    });

    // store/buy-link.js verifyBuyLink: the store and item come from the path, the rest from the query.
    const link = new URL(result.url);
    const [, , store, code] = link.pathname.split('/');
    const q = link.searchParams;
    const mac = [
      'buy-link-v1',
      decodeURIComponent(store ?? ''),
      decodeURIComponent(code ?? ''),
      q.get('user'),
      q.get('email'),
      q.get('return'),
      Number(q.get('qty')),
      Number(q.get('exp')),
      q.get('nonce'),
    ].join('|');
    expect(store).toBe('scholarmancy-uat');
    expect(code).toBe('family-annual');
    expect(q.get('sig')).toBe(createHmac('sha256', config.webhookSecret).update(mac).digest('hex'));
  });

  it('reads what the store holds for a buyer', async () => {
    const fetchMock = jest.fn().mockResolvedValue(
      jsonResponse(200, {
        userId: 'user 1',
        plan: 'family-monthly',
        active: true,
        until: '2027-01-10T00:00:00.000Z',
        subscription: { ref: 'ns_sub_9', status: 'active', planKey: 'family-monthly' },
      })
    );
    const client = new NoctusoftStoreClient(config, fetchMock);

    const result = await client.getEntitlements('user 1');

    const { url, init } = lastCall(fetchMock);
    expect(url).toBe('https://store.noctusoft.com/entitlements?userId=user%201');
    expect(init.method).toBe('GET');
    expect(init.body).toBeUndefined();
    expect(init.headers).toEqual(
      expect.objectContaining({
        'X-Api-Key': 'nsk_test_billing',
        'X-Test-Store': 'scholarmancy',
        'X-Store-Mode': 'test',
      })
    );
    expect(result).toEqual({
      active: true,
      status: 'active',
      planKey: 'family-monthly',
      subscriptionRef: 'ns_sub_9',
    });
  });

  it('reads a buyer who owns nothing as not active', async () => {
    const fetchMock = jest
      .fn()
      .mockResolvedValue(
        jsonResponse(200, { userId: 'user-1', plan: null, active: false, subscription: null })
      );
    const client = new NoctusoftStoreClient(config, fetchMock);

    await expect(client.getEntitlements('user-1')).resolves.toEqual({
      active: false,
      status: null,
      planKey: null,
      subscriptionRef: null,
    });
  });

  it('cancels a subscription at period end with the product key and store headers', async () => {
    const fetchMock = jest.fn().mockResolvedValue(
      jsonResponse(200, {
        subscriptionRef: 'ns_sub_1',
        status: 'active',
        cancelAtPeriodEnd: true,
        currentPeriodEnd: '2026-10-28T03:45:34.000Z',
      })
    );
    const client = new NoctusoftStoreClient(config, fetchMock);

    const result = await client.cancelSubscription('ns_sub_1');

    const { url, init } = lastCall(fetchMock);
    expect(url).toBe('https://store.noctusoft.com/subscriptions/ns_sub_1/cancel');
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual(
      expect.objectContaining({
        'X-Api-Key': 'nsk_test_billing',
        'X-Test-Store': 'scholarmancy',
        'X-Store-Mode': 'test',
      })
    );
    expect(JSON.parse(String(init.body))).toEqual({ atPeriodEnd: true });
    expect(result).toEqual({
      cancelAtPeriodEnd: true,
      currentPeriodEnd: '2026-10-28T03:45:34.000Z',
    });
  });

  it('cancels a subscription at once when asked to', async () => {
    const fetchMock = jest.fn().mockResolvedValue(
      jsonResponse(200, {
        subscriptionRef: 'ns_sub_1',
        status: 'canceled',
        cancelAtPeriodEnd: false,
        currentPeriodEnd: null,
      })
    );
    const client = new NoctusoftStoreClient(config, fetchMock);

    await client.cancelSubscription('ns_sub_1', { atPeriodEnd: false });

    expect(JSON.parse(String(lastCall(fetchMock).init.body))).toEqual({ atPeriodEnd: false });
  });

  const swapPlanAnswer = {
    subscriptionRef: 'ns_sub_1',
    status: 'active',
    planKey: 'NOCTU-SCHOLARMANCY-PREMIUM-MONTHLY',
    planCode: 'PREMIUM-MONTHLY',
    pendingPlanKey: null,
    currentPeriodEnd: '2026-11-28T00:00:00.000Z',
    trialEnd: null,
    cancelAtPeriodEnd: false,
    effective: 'now',
  };

  it('posts change-plan with the SKU only, so the store applies what its provider offers', async () => {
    const fetchMock = jest.fn().mockResolvedValue(jsonResponse(200, swapPlanAnswer));
    const client = new NoctusoftStoreClient(config, fetchMock);

    const result = await client.changePlan('ns_sub_1', {
      plan: 'NOCTU-SCHOLARMANCY-PREMIUM-MONTHLY',
    });

    const call = lastCall(fetchMock);
    expect(call.url).toBe('https://store.noctusoft.com/subscriptions/ns_sub_1/change-plan');
    expect(JSON.parse(String(call.init.body))).toEqual({
      plan: 'NOCTU-SCHOLARMANCY-PREMIUM-MONTHLY',
    });
    expect(result).toEqual({
      status: 'active',
      planKey: 'NOCTU-SCHOLARMANCY-PREMIUM-MONTHLY',
      pendingPlanKey: null,
      currentPeriodEnd: '2026-11-28T00:00:00.000Z',
      effective: 'now',
    });
  });

  it('sends effective when the caller names one', async () => {
    const fetchMock = jest.fn().mockResolvedValue(jsonResponse(200, swapPlanAnswer));
    const client = new NoctusoftStoreClient(config, fetchMock);

    await client.changePlan('ns_sub_1', {
      plan: 'NOCTU-SCHOLARMANCY-PREMIUM-MONTHLY',
      effective: 'next_period',
    });

    expect(JSON.parse(String(lastCall(fetchMock).init.body))).toEqual({
      plan: 'NOCTU-SCHOLARMANCY-PREMIUM-MONTHLY',
      effective: 'next_period',
    });
  });

  it('reports a scheduled change through pendingPlanKey and effective', async () => {
    const fetchMock = jest.fn().mockResolvedValue(
      jsonResponse(200, {
        ...swapPlanAnswer,
        planKey: 'NOCTU-SCHOLARMANCY-FAMILY-MONTHLY',
        pendingPlanKey: 'NOCTU-SCHOLARMANCY-PREMIUM-MONTHLY',
        effective: 'next_period',
      })
    );
    const client = new NoctusoftStoreClient(config, fetchMock);

    const result = await client.changePlan('ns_sub_1', {
      plan: 'NOCTU-SCHOLARMANCY-PREMIUM-MONTHLY',
    });

    expect(result.pendingPlanKey).toBe('NOCTU-SCHOLARMANCY-PREMIUM-MONTHLY');
    expect(result.effective).toBe('next_period');
  });

  it('carries the store status and code on a refused plan change', async () => {
    const fetchMock = jest.fn().mockResolvedValue(
      jsonResponse(422, {
        error: 'This store changes plans immediately.',
        code: 'CAPABILITY_UNSUPPORTED',
      })
    );
    const client = new NoctusoftStoreClient(config, fetchMock);

    await expect(
      client.changePlan('ns_sub_1', { plan: 'NOCTU-SCHOLARMANCY-PREMIUM-MONTHLY' })
    ).rejects.toMatchObject({ details: { status: 422, code: 'CAPABILITY_UNSUPPORTED' } });
  });

  it('returns the store page where the buyer updates their card', async () => {
    const fetchMock = jest.fn().mockResolvedValue(
      jsonResponse(200, {
        subscriptionRef: 'ns_sub_1',
        step: { kind: 'redirect', url: 'https://billing.stripe.com/p/session/test_1' },
      })
    );
    const client = new NoctusoftStoreClient(config, fetchMock);

    const url = await client.updatePaymentMethod('ns_sub_1', 'https://app/dashboard/billing');

    const call = lastCall(fetchMock);
    expect(call.url).toBe(
      'https://store.noctusoft.com/subscriptions/ns_sub_1/update-payment-method'
    );
    expect(JSON.parse(String(call.init.body))).toEqual({
      returnUrl: 'https://app/dashboard/billing',
    });
    expect(url).toBe('https://billing.stripe.com/p/session/test_1');
  });

  it('refunds a payment by its store ref', async () => {
    const fetchMock = jest.fn().mockResolvedValue(
      jsonResponse(200, {
        refundRef: 'ns_ref_1',
        paymentRef: 'ns_pay_1',
        status: 'succeeded',
        amountCents: 500,
      })
    );
    const client = new NoctusoftStoreClient(config, fetchMock);

    const result = await client.refundPayment('ns_pay_1', {
      amountCents: 500,
      reason: 'Customer request',
      idempotencyKey: 'refund-1',
    });

    const call = lastCall(fetchMock);
    expect(call.url).toBe('https://store.noctusoft.com/payments/ns_pay_1/refund');
    expect(JSON.parse(String(call.init.body))).toEqual({
      amountCents: 500,
      reason: 'Customer request',
      idempotencyKey: 'refund-1',
    });
    expect(result).toEqual({ refundRef: 'ns_ref_1', status: 'succeeded', amountCents: 500 });
  });

  it('refunds the payment a subscription last took, and says which payment that was', async () => {
    const fetchMock = jest.fn().mockResolvedValue(
      jsonResponse(200, {
        refundRef: 'ns_ref_2',
        paymentRef: 'ns_pay_first',
        subscriptionRef: 'ns_sub 9',
        status: 'succeeded',
        amountCents: 999,
      })
    );
    const client = new NoctusoftStoreClient(config, fetchMock);

    const result = await client.refundSubscription('ns_sub 9', {
      reason: 'Customer request',
      idempotencyKey: 'refund-3',
    });

    const call = lastCall(fetchMock);
    expect(call.url).toBe('https://store.noctusoft.com/subscriptions/ns_sub%209/refund');
    expect(call.init.method).toBe('POST');
    expect(JSON.parse(String(call.init.body))).toEqual({
      reason: 'Customer request',
      idempotencyKey: 'refund-3',
    });
    expect(result).toEqual({
      refundRef: 'ns_ref_2',
      paymentRef: 'ns_pay_first',
      status: 'succeeded',
      amountCents: 999,
    });
  });

  it('reads what a buyer has bought, refunds included', async () => {
    const fetchMock = jest.fn().mockResolvedValue(
      jsonResponse(200, {
        store: 'scholarmancy',
        purchases: [
          {
            kind: 'plan',
            subscriptionRef: 'ns_sub_9',
            paymentRef: null,
            status: 'ended',
            subscriptionStatus: 'canceled',
            plan: 'family-monthly',
            amountCents: 999,
            refundedCents: 999,
            lastRefundStatus: 'succeeded',
            lastRefundCents: 999,
            updatedAt: '2026-11-13T10:00:00.000Z',
          },
          { kind: 'order', paymentRef: 'ns_pay_7', status: 'paid', refundedCents: null },
        ],
      })
    );
    const client = new NoctusoftStoreClient(config, fetchMock);

    const result = await client.getPurchases('user 1');

    const { url, init } = lastCall(fetchMock);
    expect(url).toBe('https://store.noctusoft.com/purchases?userId=user%201&limit=200');
    expect(init.method).toBe('GET');
    expect(result).toEqual([
      {
        subscriptionRef: 'ns_sub_9',
        paymentRef: null,
        status: 'ended',
        subscriptionStatus: 'canceled',
        planKey: 'family-monthly',
        refundedCents: 999,
        lastRefundStatus: 'succeeded',
        lastRefundCents: 999,
        updatedAt: '2026-11-13T10:00:00.000Z',
      },
      {
        subscriptionRef: null,
        paymentRef: 'ns_pay_7',
        status: 'paid',
        subscriptionStatus: null,
        planKey: null,
        refundedCents: null,
        lastRefundStatus: null,
        lastRefundCents: null,
        updatedAt: null,
      },
    ]);
  });

  it('reads a buyer with no purchases as an empty list', async () => {
    const fetchMock = jest.fn().mockResolvedValue(jsonResponse(200, { store: 'scholarmancy' }));
    const client = new NoctusoftStoreClient(config, fetchMock);

    await expect(client.getPurchases('user-1')).resolves.toEqual([]);
  });

  it('turns a store error into an ExternalServiceError that names the store code', async () => {
    const fetchMock = jest
      .fn()
      .mockImplementation(() =>
        Promise.resolve(jsonResponse(404, { error: 'No such payment.', code: 'NOT_FOUND' }))
      );
    const client = new NoctusoftStoreClient(config, fetchMock);

    await expect(
      client.refundPayment('ns_pay_missing', { idempotencyKey: 'refund-2' })
    ).rejects.toThrow(ExternalServiceError);
    await expect(
      client.refundPayment('ns_pay_missing', { idempotencyKey: 'refund-2' })
    ).rejects.toThrow(/NOT_FOUND/);
  });
});
