import request from 'supertest';
import express, { type Express } from 'express';
import { MongoClient, ObjectId, type Db } from 'mongodb';
import { noctusoftWebhookRouter } from './noctusoftWebhook';
import { signNoctusoftWebhookBody } from '../../../services/noctusoft-store/verifyNoctusoftWebhookSignature';
import { SubscriptionRepository, WebhookEventRepository } from '@scholaracle/database';
import { ExternalServiceError } from '@scholaracle/contracts';
import type { INoctusoftStoreClient } from '../../../services/noctusoft-store/NoctusoftStoreClient';

describe('Noctusoft store webhook', () => {
  let app: Express;
  let client: MongoClient;
  let database: Db;
  const webhookSecret = 'whsec_test';

  const USERS = {
    buyer: new ObjectId().toHexString(),
    family: new ObjectId().toHexString(),
    template: new ObjectId().toHexString(),
    legacy: new ObjectId().toHexString(),
    dup: new ObjectId().toHexString(),
    firstCharge: new ObjectId().toHexString(),
    cancel: new ObjectId().toHexString(),
    scheduled: new ObjectId().toHexString(),
    past: new ObjectId().toHexString(),
  };

  interface IEventOverrides {
    readonly id?: string;
    readonly userId?: string | null;
    readonly code?: string | null;
    readonly amountCents?: number;
    readonly paymentId?: string | null;
    readonly subscriptionId?: string | null;
    readonly subscription?: Record<string, unknown> | null;
    readonly refundId?: string | null;
    readonly refundedCents?: number;
    readonly actionUrl?: string | null;
    readonly receipt?: { readonly url?: string | null; readonly pdfUrl?: string | null } | null;
  }

  function makeEvent(type: string, overrides: IEventOverrides = {}): string {
    const code =
      overrides.code === undefined ? 'NOCTU-SCHOLARMANCY-STARTER-MONTHLY' : overrides.code;
    return JSON.stringify({
      id: overrides.id ?? `rel_evt_${Date.now()}_${Math.random()}`,
      type,
      version: 1,
      store: 'scholarmancy',
      product: 'scholarmancy',
      mode: 'test',
      occurredAt: '2026-09-27T16:00:00Z',
      buyer: {
        userId: overrides.userId === undefined ? USERS.buyer : overrides.userId,
        email: 'parent@example.com',
      },
      item: code === null ? null : { code, key: null, kind: 'plan', name: 'Plan', quantity: 1 },
      money: {
        amountCents: overrides.amountCents ?? 999,
        currency: 'USD',
        refundedCents: overrides.refundedCents ?? 0,
        feeCents: null,
      },
      refs: {
        orderId: 'ord_rel_1',
        paymentId: overrides.paymentId === undefined ? 'pay_rel_1' : overrides.paymentId,
        subscriptionId:
          overrides.subscriptionId === undefined ? 'sub_rel_1' : overrides.subscriptionId,
        refundId: overrides.refundId ?? null,
        disputeId: null,
      },
      subscription: overrides.subscription ?? null,
      seller: null,
      action:
        overrides.actionUrl === undefined
          ? null
          : overrides.actionUrl === null
            ? null
            : { url: overrides.actionUrl },
      ...(overrides.receipt !== undefined ? { receipt: overrides.receipt } : {}),
      entitlements: {},
    });
  }

  function sign(body: string): string {
    return signNoctusoftWebhookBody(body, webhookSecret);
  }

  function post(body: string, signature: string | null = sign(body)): request.Test {
    const req = request(app).post('/webhook').set('Content-Type', 'application/json');
    return signature === null
      ? req.send(body)
      : req.set('x-noctusoft-signature', signature).send(body);
  }

  async function insertSubscription(
    userId: string,
    plan: string,
    extra: Record<string, unknown> = {}
  ): Promise<void> {
    await database.collection('subscriptions').insertOne({
      userId,
      plan,
      status: 'active',
      billingCycle: 'monthly',
      currentPeriodStart: new Date(),
      currentPeriodEnd: new Date(),
      cancelAtPeriodEnd: false,
      createdAt: new Date(),
      updatedAt: new Date(),
      ...extra,
    });
  }

  beforeAll(async () => {
    const uri = process.env['MONGODB_URI'] ?? 'mongodb://localhost:27017';
    client = new MongoClient(uri);
    await client.connect();
    database = client.db('scholaracle_test_noctusoft_wh');

    app = express();
    app.use(express.text({ type: 'application/json' }));
    await new WebhookEventRepository(database).ensureIndexes();
    app.use(
      '/webhook',
      noctusoftWebhookRouter({
        database,
        webhookSecret,
        storeAlias: 'scholarmancy',
        storeMode: 'test',
      })
    );
  });

  afterAll(async () => {
    await client.close();
  });

  beforeEach(async () => {
    await database.collection('payments').deleteMany({});
    await database.collection('subscriptions').deleteMany({});
    await database.collection('users').deleteMany({});
    await database.collection('webhook_events').deleteMany({});
    await database.collection('billing_orphans').deleteMany({});
    await database.collection('users').insertMany(
      Object.entries(USERS).map(([name, id]) => ({
        _id: new ObjectId(id),
        email: `${name}@example.com`,
        name,
        role: 'parent',
        createdAt: new Date(),
        updatedAt: new Date(),
      }))
    );
  });

  it('returns 400 without signature header', async () => {
    const res = await post(makeEvent('purchase.paid'), null);
    expect(res.status).toBe(400);
  });

  it('returns 403 with invalid signature', async () => {
    const res = await post(makeEvent('purchase.paid'), 'bad');
    expect(res.status).toBe(403);
  });

  it('grants the plan named by the item code on purchase.paid', async () => {
    const body = makeEvent('purchase.paid', {
      code: 'NOCTU-SCHOLARMANCY-PREMIUM-ANNUAL',
      amountCents: 19999,
      paymentId: 'pay_store_1',
    });

    const res = await post(body);

    expect(res.status).toBe(200);
    const sub = await database.collection('subscriptions').findOne({ userId: USERS.buyer });
    expect(sub!['plan']).toBe('premium');
    expect(sub!['billingCycle']).toBe('annual');
    const payment = await database.collection('payments').findOne({ userId: USERS.buyer });
    expect(payment!['storePaymentId']).toBe('pay_store_1');
    expect(payment!['amount']).toBe(19999);
  });

  it('persists receiptUrl from receipt.pdfUrl on subscription.renewed', async () => {
    const pdfUrl = 'https://store.noctusoft.com/receipt/ns_rcp_pdf_1';
    const hostedUrl = 'https://store.noctusoft.com/receipt/ns_rcp_host_1';
    const body = makeEvent('subscription.renewed', {
      paymentId: 'pay_receipt_renew_1',
      receipt: { pdfUrl, url: hostedUrl },
      subscription: { status: 'active', cancelScheduled: false },
    });

    await post(body).expect(200);

    const payment = await database
      .collection('payments')
      .findOne({ storePaymentId: 'pay_receipt_renew_1' });
    expect(payment!['receiptUrl']).toBe(pdfUrl);
  });

  it('persists receiptUrl from receipt.url when pdfUrl is absent', async () => {
    const hostedUrl = 'https://store.noctusoft.com/receipt/ns_rcp_url_only';
    await post(
      makeEvent('subscription.renewed', {
        paymentId: 'pay_receipt_url_only',
        receipt: { url: hostedUrl },
        subscription: { status: 'active', cancelScheduled: false },
      })
    ).expect(200);

    const payment = await database
      .collection('payments')
      .findOne({ storePaymentId: 'pay_receipt_url_only' });
    expect(payment!['receiptUrl']).toBe(hostedUrl);
  });

  it('does not set receiptUrl when receipt is null', async () => {
    await post(
      makeEvent('subscription.renewed', {
        paymentId: 'pay_receipt_null',
        receipt: null,
        subscription: { status: 'active', cancelScheduled: false },
      })
    ).expect(200);

    const payment = await database
      .collection('payments')
      .findOne({ storePaymentId: 'pay_receipt_null' });
    expect(payment!['receiptUrl']).toBeUndefined();
  });

  it('does not set receiptUrl when receipt urls are null', async () => {
    await post(
      makeEvent('subscription.renewed', {
        paymentId: 'pay_receipt_empty',
        receipt: { url: null, pdfUrl: null },
        subscription: { status: 'active', cancelScheduled: false },
      })
    ).expect(200);

    const payment = await database
      .collection('payments')
      .findOne({ storePaymentId: 'pay_receipt_empty' });
    expect(payment!['receiptUrl']).toBeUndefined();
  });

  it('does not persist receiptUrl from action.url alone', async () => {
    await post(
      makeEvent('purchase.paid', {
        paymentId: 'pay_action_only',
        actionUrl: 'https://store.noctusoft.com/pay/invoice_ns_1',
      })
    ).expect(200);

    const payment = await database
      .collection('payments')
      .findOne({ storePaymentId: 'pay_action_only' });
    expect(payment!['receiptUrl']).toBeUndefined();
  });

  it('backfills receiptUrl when a later paid event includes receipt', async () => {
    const paymentId = 'pay_backfill_receipt';
    const receiptUrl = 'https://store.noctusoft.com/receipt/ns_rcp_backfill';

    await post(
      makeEvent('purchase.paid', {
        id: 'evt_no_receipt_yet',
        paymentId,
      })
    ).expect(200);

    const before = await database.collection('payments').findOne({ storePaymentId: paymentId });
    expect(before!['receiptUrl']).toBeUndefined();

    await post(
      makeEvent('purchase.paid', {
        id: 'evt_receipt_arrived',
        paymentId,
        receipt: { url: receiptUrl, pdfUrl: receiptUrl },
      })
    ).expect(200);

    const after = await database.collection('payments').findOne({ storePaymentId: paymentId });
    expect(after!['receiptUrl']).toBe(receiptUrl);
  });

  it('keeps the store subscription ref on subscription.started', async () => {
    const body = makeEvent('subscription.started', {
      userId: USERS.family,
      code: 'NOCTU-SCHOLARMANCY-FAMILY-ANNUAL',
      amountCents: 49999,
      subscriptionId: 'sub_rel_42',
    });

    const res = await post(body);

    expect(res.status).toBe(200);
    const sub = await database.collection('subscriptions').findOne({ userId: USERS.family });
    expect(sub!['plan']).toBe('family');
    expect(sub!['billingCycle']).toBe('annual');
    expect(sub!['storeSubscriptionId']).toBe('sub_rel_42');
  });

  it('records the first charge from subscription.started, which carries no payment ref', async () => {
    const body = makeEvent('subscription.started', {
      userId: USERS.firstCharge,
      amountCents: 999,
      paymentId: null,
      subscriptionId: 'ns_sub_first',
      subscription: { status: 'active', cancelScheduled: false },
    });

    const res = await post(body);

    expect(res.status).toBe(200);
    const payments = await database
      .collection('payments')
      .find({ userId: USERS.firstCharge })
      .toArray();
    expect(payments).toHaveLength(1);
    expect(payments[0]!['amount']).toBe(999);
    expect(payments[0]!['storeSubscriptionId']).toBe('ns_sub_first');
    expect(payments[0]!['storePaymentId']).toBeUndefined();
  });

  it('acknowledges an event for a buyer who is not a Scholarmancy user and writes nothing', async () => {
    const res = await post(
      makeEvent('subscription.started', { userId: 'tester:someone@example.com' })
    );
    const unknownObjectId = new ObjectId().toHexString();
    const res2 = await post(makeEvent('purchase.paid', { userId: unknownObjectId }));

    expect(res.status).toBe(200);
    expect(res2.status).toBe(200);
    expect(await database.collection('subscriptions').countDocuments({})).toBe(0);
    expect(await database.collection('payments').countDocuments({})).toBe(0);
  });

  it('acknowledges a paid event for an item that is not a Scholarmancy plan and grants nothing', async () => {
    const body = makeEvent('subscription.started', {
      userId: USERS.template,
      code: 'NOCTU-SCHOLARMANCY-STR-0001',
      amountCents: 999,
    });

    const res = await post(body);

    expect(res.status).toBe(200);
    expect(
      await database.collection('subscriptions').findOne({ userId: USERS.template })
    ).toBeNull();
    expect(await database.collection('payments').findOne({ userId: USERS.template })).toBeNull();
  });

  it('ignores a pre-v1 body that carries the buyer under data', async () => {
    const body = JSON.stringify({
      version: 1,
      id: 'evt_pre_v1',
      type: 'purchase.paid',
      data: {
        userId: USERS.legacy,
        plan: 'premium',
        billingCycle: 'monthly',
        amountCents: 1999,
        paymentId: 'pay_legacy',
      },
    });

    const res = await post(body);

    expect(res.status).toBe(200);
    expect(await database.collection('subscriptions').findOne({ userId: USERS.legacy })).toBeNull();
  });

  it('dedupes repeated event id', async () => {
    const body = makeEvent('subscription.renewed', { userId: USERS.dup, id: 'evt_fixed_dup' });

    await post(body);
    const second = await post(body);

    expect(second.body.deduped).toBe(true);
    const payments = await database.collection('payments').find({ userId: USERS.dup }).toArray();
    expect(payments.length).toBe(1);
  });

  it('marks subscription cancelled', async () => {
    await insertSubscription(USERS.cancel, 'premium');

    const res = await post(makeEvent('subscription.canceled', { userId: USERS.cancel }));

    expect(res.status).toBe(200);
    const sub = await database.collection('subscriptions').findOne({ userId: USERS.cancel });
    expect(sub!['status']).toBe('cancelled');
  });

  it('syncs a cancel scheduled at period end from subscription.changed', async () => {
    await insertSubscription(USERS.scheduled, 'starter');

    const res = await post(
      makeEvent('subscription.changed', {
        userId: USERS.scheduled,
        subscription: { status: 'active', cancelScheduled: true },
      })
    );

    expect(res.status).toBe(200);
    const sub = await database.collection('subscriptions').findOne({ userId: USERS.scheduled });
    expect(sub!['status']).toBe('active');
    expect(sub!['cancelAtPeriodEnd']).toBe(true);
  });

  it('records a refund made in the store console from purchase.refunded', async () => {
    await database.collection('payments').insertOne({
      userId: USERS.buyer,
      amount: 999,
      amountRefunded: 0,
      currency: 'usd',
      status: 'succeeded',
      paymentMethod: 'card',
      storePaymentId: 'ns_pay_refund',
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const res = await post(
      makeEvent('purchase.refunded', {
        userId: null,
        paymentId: 'ns_pay_refund',
        refundId: 'ns_ref_9',
        refundedCents: 999,
      })
    );

    expect(res.status).toBe(200);
    const payment = await database
      .collection('payments')
      .findOne({ storePaymentId: 'ns_pay_refund' });
    expect(payment!['status']).toBe('refunded');
    expect(payment!['amountRefunded']).toBe(999);
    expect(payment!['refundId']).toBe('ns_ref_9');
  });

  it('skips a purchase.refunded that the admin refund already recorded', async () => {
    await database.collection('payments').insertOne({
      userId: USERS.buyer,
      amount: 999,
      amountRefunded: 500,
      currency: 'usd',
      status: 'partially_refunded',
      paymentMethod: 'card',
      storePaymentId: 'ns_pay_refund',
      refundId: 'ns_ref_9',
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const res = await post(
      makeEvent('purchase.refunded', {
        paymentId: 'ns_pay_refund',
        refundId: 'ns_ref_9',
        refundedCents: 500,
      })
    );

    expect(res.status).toBe(200);
    const payment = await database
      .collection('payments')
      .findOne({ storePaymentId: 'ns_pay_refund' });
    expect(payment!['amountRefunded']).toBe(500);
  });

  describe('a refund stops the plan', () => {
    const cancelSubscription = jest.fn<
      ReturnType<INoctusoftStoreClient['cancelSubscription']>,
      Parameters<INoctusoftStoreClient['cancelSubscription']>
    >();

    function postWithStore(body: string): request.Test {
      const withStore = express();
      withStore.use(express.text({ type: 'application/json' }));
      withStore.use(
        '/webhook',
        noctusoftWebhookRouter({
          database,
          webhookSecret,
          storeAlias: 'scholarmancy',
          storeMode: 'test',
          storeClient: { cancelSubscription },
        })
      );
      return request(withStore)
        .post('/webhook')
        .set('Content-Type', 'application/json')
        .set('x-noctusoft-signature', sign(body))
        .send(body);
    }

    async function givenPaidPlan(payment: Record<string, unknown> = {}): Promise<void> {
      await insertSubscription(USERS.buyer, 'family', { storeSubscriptionId: 'sub_rel_1' });
      await database.collection('payments').insertOne({
        userId: USERS.buyer,
        amount: 999,
        amountRefunded: 0,
        currency: 'usd',
        status: 'succeeded',
        paymentMethod: 'card',
        storePaymentId: 'ns_pay_refund',
        storeSubscriptionId: 'sub_rel_1',
        createdAt: new Date(),
        updatedAt: new Date(),
        ...payment,
      });
    }

    function refundEvent(overrides: IEventOverrides = {}): string {
      return makeEvent('purchase.refunded', {
        userId: null,
        paymentId: 'ns_pay_refund',
        refundId: 'ns_ref_9',
        refundedCents: 500,
        ...overrides,
      });
    }

    async function buyerSubscription(): Promise<Record<string, unknown> | null> {
      return database.collection('subscriptions').findOne({ userId: USERS.buyer });
    }

    beforeEach(() => {
      cancelSubscription.mockReset();
      cancelSubscription.mockResolvedValue({ cancelAtPeriodEnd: false, currentPeriodEnd: null });
    });

    it('ends the plan and cancels the store subscription now, for a partial refund too', async () => {
      await givenPaidPlan();

      const res = await postWithStore(refundEvent());

      expect(res.status).toBe(200);
      expect(cancelSubscription).toHaveBeenCalledWith('sub_rel_1', { atPeriodEnd: false });
      const sub = await buyerSubscription();
      expect(sub!['status']).toBe('cancelled');
      expect(sub!['cancellationReason']).toBe('refunded');
      const payment = await database
        .collection('payments')
        .findOne({ storePaymentId: 'ns_pay_refund' });
      expect(payment!['amountRefunded']).toBe(500);
    });

    it('ends the plan for a refund the admin page already recorded', async () => {
      await givenPaidPlan({
        amountRefunded: 500,
        status: 'partially_refunded',
        refundId: 'ns_ref_9',
      });

      const res = await postWithStore(refundEvent());

      expect(res.status).toBe(200);
      expect((await buyerSubscription())!['status']).toBe('cancelled');
      const payment = await database
        .collection('payments')
        .findOne({ storePaymentId: 'ns_pay_refund' });
      expect(payment!['amountRefunded']).toBe(500);
    });

    it('records the refund once when the store fails and the event comes again', async () => {
      await givenPaidPlan();
      const body = refundEvent({ id: 'evt_refund_retry', refundId: null, refundedCents: 999 });
      cancelSubscription.mockRejectedValueOnce(
        new ExternalServiceError('Store 503 UNAVAILABLE: down', { status: 503, code: null })
      );

      const first = await postWithStore(body);
      const afterFirst = await database
        .collection('payments')
        .findOne({ storePaymentId: 'ns_pay_refund' });
      const retry = await postWithStore(body);

      expect(first.status).toBeGreaterThanOrEqual(500);
      expect(afterFirst!['amountRefunded']).toBe(0);
      expect(retry.status).toBe(200);
      const payment = await database
        .collection('payments')
        .findOne({ storePaymentId: 'ns_pay_refund' });
      expect(payment!['amountRefunded']).toBe(999);
      expect((await buyerSubscription())!['status']).toBe('cancelled');
    });

    it('ends no plan for a refund that matches no payment, and reports it', async () => {
      await insertSubscription(USERS.buyer, 'family', { storeSubscriptionId: 'sub_rel_1' });

      const res = await postWithStore(refundEvent({ paymentId: 'ns_pay_unknown' }));

      expect(res.status).toBe(200);
      expect(cancelSubscription).not.toHaveBeenCalled();
      expect((await buyerSubscription())!['status']).toBe('active');
      expect(await database.collection('billing_orphans').countDocuments({})).toBe(1);
    });

    describe('of a first bill, made outside this server', () => {
      const getPurchases = jest.fn<
        ReturnType<INoctusoftStoreClient['getPurchases']>,
        Parameters<INoctusoftStoreClient['getPurchases']>
      >();

      function postWithPurchases(body: string): request.Test {
        const withStore = express();
        withStore.use(express.text({ type: 'application/json' }));
        withStore.use(
          '/webhook',
          noctusoftWebhookRouter({
            database,
            webhookSecret,
            storeAlias: 'scholarmancy',
            storeMode: 'test',
            storeClient: { cancelSubscription, getPurchases },
          })
        );
        return request(withStore)
          .post('/webhook')
          .set('Content-Type', 'application/json')
          .set('x-noctusoft-signature', sign(body))
          .send(body);
      }

      /** The plan as the store's start event leaves it: a first charge with no payment ref. */
      async function givenPlanStartedAtTheStore(): Promise<void> {
        const started = await post(
          makeEvent('subscription.started', {
            amountCents: 999,
            paymentId: null,
            subscriptionId: 'ns_sub_first',
            subscription: { status: 'active', cancelScheduled: false },
          })
        );
        expect(started.status).toBe(200);
      }

      /** The store's refund event: a payment ref and an amount, no buyer and no subscription. */
      function firstBillRefund(overrides: IEventOverrides = {}): string {
        return refundEvent({
          paymentId: 'ns_pay_first',
          subscriptionId: null,
          refundId: 'ns_ref_first',
          refundedCents: 999,
          ...overrides,
        });
      }

      function storeShowsRefunded(refundedCents: number): void {
        getPurchases.mockResolvedValue([
          {
            subscriptionRef: 'ns_sub_first',
            paymentRef: null,
            status: refundedCents >= 999 ? 'refunded' : 'partially_refunded',
            refundedCents,
            lastRefundStatus: 'succeeded',
            lastRefundCents: refundedCents,
            updatedAt: '2026-09-27T16:00:03Z',
          },
        ]);
      }

      async function firstCharge(): Promise<Record<string, unknown> | null> {
        return database.collection('payments').findOne({ storeSubscriptionId: 'ns_sub_first' });
      }

      beforeEach(() => {
        getPurchases.mockReset();
      });

      it('ends the plan, cancels at the store and records the refund on the first charge', async () => {
        await givenPlanStartedAtTheStore();
        storeShowsRefunded(999);

        const res = await postWithPurchases(firstBillRefund());

        expect(res.status).toBe(200);
        expect(getPurchases).toHaveBeenCalledWith(USERS.buyer);
        expect(cancelSubscription).toHaveBeenCalledWith('ns_sub_first', { atPeriodEnd: false });
        const sub = await buyerSubscription();
        expect(sub!['status']).toBe('cancelled');
        expect(sub!['cancellationReason']).toBe('refunded');
        const charge = await firstCharge();
        expect(charge!['storePaymentId']).toBe('ns_pay_first');
        expect(charge!['amountRefunded']).toBe(999);
        expect(charge!['status']).toBe('refunded');
        expect(await database.collection('billing_orphans').countDocuments({})).toBe(0);
      });

      it('ends the plan for a partial refund of the first bill too', async () => {
        await givenPlanStartedAtTheStore();
        storeShowsRefunded(400);

        const res = await postWithPurchases(firstBillRefund({ refundedCents: 400 }));

        expect(res.status).toBe(200);
        expect((await buyerSubscription())!['status']).toBe('cancelled');
        expect((await firstCharge())!['amountRefunded']).toBe(400);
      });

      it('records the refund once when the store fails to cancel and the event comes again', async () => {
        await givenPlanStartedAtTheStore();
        storeShowsRefunded(999);
        const body = firstBillRefund({ id: 'evt_first_refund_retry' });
        cancelSubscription.mockRejectedValueOnce(
          new ExternalServiceError('Store 503 UNAVAILABLE: down', { status: 503, code: null })
        );

        const first = await postWithPurchases(body);
        const afterFirst = await firstCharge();
        const retry = await postWithPurchases(body);

        expect(first.status).toBeGreaterThanOrEqual(500);
        expect(afterFirst!['amountRefunded']).toBe(0);
        expect(retry.status).toBe(200);
        expect((await firstCharge())!['amountRefunded']).toBe(999);
        expect((await buyerSubscription())!['status']).toBe('cancelled');
        expect(await database.collection('billing_orphans').countDocuments({})).toBe(0);
      });

      it('asks for the event again when the store cannot say what was refunded', async () => {
        await givenPlanStartedAtTheStore();
        getPurchases.mockRejectedValue(
          new ExternalServiceError('Store 503 UNAVAILABLE: down', { status: 503, code: null })
        );

        const res = await postWithPurchases(firstBillRefund());

        expect(res.status).toBeGreaterThanOrEqual(500);
        expect((await buyerSubscription())!['status']).toBe('active');
        expect((await firstCharge())!['amountRefunded']).toBe(0);
        expect(await database.collection('billing_orphans').countDocuments({})).toBe(0);
      });

      it('ends no plan and reports the refund when the store shows no first bill refunded', async () => {
        await givenPlanStartedAtTheStore();
        storeShowsRefunded(0);

        const res = await postWithPurchases(firstBillRefund());

        expect(res.status).toBe(200);
        expect(cancelSubscription).not.toHaveBeenCalled();
        expect((await buyerSubscription())!['status']).toBe('active');
        expect((await firstCharge())!['storePaymentId']).toBeUndefined();
        expect(await database.collection('billing_orphans').countDocuments({})).toBe(1);
      });

      it('does not ask the store about a refund whose payment is already recorded', async () => {
        await givenPaidPlan();

        const res = await postWithPurchases(refundEvent());

        expect(res.status).toBe(200);
        expect(getPurchases).not.toHaveBeenCalled();
      });
    });
  });

  describe('a payment that did not go through ends the plan at once', () => {
    const cancelSubscription = jest.fn<
      ReturnType<INoctusoftStoreClient['cancelSubscription']>,
      Parameters<INoctusoftStoreClient['cancelSubscription']>
    >();

    function appWithStore(): Express {
      const withStore = express();
      withStore.use(express.text({ type: 'application/json' }));
      withStore.use(
        '/webhook',
        noctusoftWebhookRouter({
          database,
          webhookSecret,
          storeAlias: 'scholarmancy',
          storeMode: 'test',
          storeClient: { cancelSubscription },
        })
      );
      return withStore;
    }

    function postWithStore(body: string): request.Test {
      return request(appWithStore())
        .post('/webhook')
        .set('Content-Type', 'application/json')
        .set('x-noctusoft-signature', sign(body))
        .send(body);
    }

    /** Last changed before the events' occurredAt (2026-09-27), as a plan whose payment then failed. */
    const beforeFailure = { updatedAt: new Date('2026-09-01T00:00:00Z') };

    async function pastSubscription(): Promise<Record<string, unknown> | null> {
      return database.collection('subscriptions').findOne({ userId: USERS.past });
    }

    beforeEach(() => {
      cancelSubscription.mockReset();
      cancelSubscription.mockResolvedValue({ cancelAtPeriodEnd: false, currentPeriodEnd: null });
    });

    it('ends the plan and asks the store to cancel now on payment_failed', async () => {
      await insertSubscription(USERS.past, 'starter', {
        storeSubscriptionId: 'sub_rel_1',
        ...beforeFailure,
      });

      const res = await postWithStore(
        makeEvent('subscription.payment_failed', { userId: USERS.past })
      );

      expect(res.status).toBe(200);
      const sub = await pastSubscription();
      expect(sub!['status']).toBe('cancelled');
      expect(sub!['cancellationReason']).toBe('payment_failed');
      expect(sub!['cancelAtPeriodEnd']).toBe(false);
      expect(cancelSubscription).toHaveBeenCalledWith('sub_rel_1', { atPeriodEnd: false });
      const repo = new SubscriptionRepository(database);
      expect((await repo.findByUserId(USERS.past))!.effectivePlan()).toBe('free');
    });

    it('ends the plan when the store reports the subscription past due', async () => {
      await insertSubscription(USERS.past, 'premium', {
        storeSubscriptionId: 'sub_rel_1',
        ...beforeFailure,
      });

      const res = await postWithStore(
        makeEvent('subscription.changed', {
          userId: USERS.past,
          subscription: { status: 'past_due', currentPeriodEnd: '2099-01-01T00:00:00Z' },
        })
      );

      expect(res.status).toBe(200);
      expect((await pastSubscription())!['status']).toBe('cancelled');
      expect(cancelSubscription).toHaveBeenCalledWith('sub_rel_1', { atPeriodEnd: false });
    });

    it('still ends the plan when this server has no store keys', async () => {
      await insertSubscription(USERS.past, 'starter', {
        storeSubscriptionId: 'sub_rel_1',
        ...beforeFailure,
      });

      const res = await post(makeEvent('subscription.payment_failed', { userId: USERS.past }));

      expect(res.status).toBe(200);
      const sub = await pastSubscription();
      expect(sub!['status']).toBe('cancelled');
      expect(sub!['cancellationReason']).toBe('payment_failed');
    });

    it('asks the store to send the event again when the store fails, then finishes on the retry', async () => {
      await insertSubscription(USERS.past, 'starter', {
        storeSubscriptionId: 'sub_rel_1',
        ...beforeFailure,
      });
      const body = makeEvent('subscription.payment_failed', {
        id: 'evt_past_due_retry',
        userId: USERS.past,
      });
      cancelSubscription.mockRejectedValueOnce(
        new ExternalServiceError('Store 503 UNAVAILABLE: down', { status: 503, code: null })
      );

      const first = await postWithStore(body);
      const retry = await postWithStore(body);

      expect(first.status).toBeGreaterThanOrEqual(500);
      expect(retry.status).toBe(200);
      expect(retry.body.deduped).toBeUndefined();
      expect(cancelSubscription).toHaveBeenCalledTimes(2);
      expect((await pastSubscription())!['status']).toBe('cancelled');
    });

    it('accepts the event when the store says the subscription is already over', async () => {
      await insertSubscription(USERS.past, 'starter', {
        storeSubscriptionId: 'sub_rel_1',
        ...beforeFailure,
      });
      cancelSubscription.mockRejectedValueOnce(
        new ExternalServiceError('Store 409 ALREADY_CANCELED: done', {
          status: 409,
          code: 'ALREADY_CANCELED',
        })
      );

      const res = await postWithStore(
        makeEvent('subscription.payment_failed', { userId: USERS.past })
      );

      expect(res.status).toBe(200);
      expect((await pastSubscription())!['status']).toBe('cancelled');
    });

    it('leaves a newer plan alone when the failed payment is for an older subscription', async () => {
      await insertSubscription(USERS.past, 'family', {
        storeSubscriptionId: 'sub_newer',
        ...beforeFailure,
      });

      const res = await postWithStore(
        makeEvent('subscription.payment_failed', {
          userId: USERS.past,
          subscriptionId: 'sub_older',
        })
      );

      expect(res.status).toBe(200);
      const sub = await pastSubscription();
      expect(sub!['status']).toBe('active');
      expect(sub!['plan']).toBe('family');
      expect(cancelSubscription).toHaveBeenCalledWith('sub_older', { atPeriodEnd: false });
    });

    it('cancels nothing when a payment went through after the failure', async () => {
      // The renewal was recorded after the failure (out-of-order or resent event).
      await insertSubscription(USERS.past, 'starter', {
        storeSubscriptionId: 'sub_rel_1',
        updatedAt: new Date('2026-09-28T00:00:00Z'),
      });

      const res = await postWithStore(
        makeEvent('subscription.payment_failed', { userId: USERS.past })
      );

      expect(res.status).toBe(200);
      expect((await pastSubscription())!['status']).toBe('active');
      expect(cancelSubscription).not.toHaveBeenCalled();
    });

    it('leaves a plan granted here (no store subscription) alone', async () => {
      await insertSubscription(USERS.past, 'family', beforeFailure);

      const res = await postWithStore(
        makeEvent('subscription.payment_failed', { userId: USERS.past })
      );

      expect(res.status).toBe(200);
      expect((await pastSubscription())!['status']).toBe('active');
      expect(cancelSubscription).toHaveBeenCalledWith('sub_rel_1', { atPeriodEnd: false });
    });
  });

  describe('environment isolation', () => {
    function appFor(storeAlias: string, storeMode: 'test' | 'live'): Express {
      const isolated = express();
      isolated.use(express.text({ type: 'application/json' }));
      isolated.use(
        '/webhook',
        noctusoftWebhookRouter({ database, webhookSecret, storeAlias, storeMode })
      );
      return isolated;
    }

    function postTo(target: Express, body: string): request.Test {
      return request(target)
        .post('/webhook')
        .set('Content-Type', 'application/json')
        .set('x-noctusoft-signature', sign(body))
        .send(body);
    }

    it('ignores a test-mode event in a live environment and grants nothing', async () => {
      const body = makeEvent('purchase.paid', { code: 'NOCTU-SCHOLARMANCY-FAMILY-MONTHLY' });

      const res = await postTo(appFor('scholarmancy', 'live'), body);

      expect(res.status).toBe(200);
      expect(res.body.ignored).toBe('mode');
      expect(await database.collection('subscriptions').countDocuments({})).toBe(0);
    });

    it('ignores an event from another store alias', async () => {
      const body = makeEvent('purchase.paid');

      const res = await postTo(appFor('scholarmancy-uat', 'test'), body);

      expect(res.body.ignored).toBe('store');
      expect(await database.collection('subscriptions').countDocuments({})).toBe(0);
    });

    it('applies an event whose store and mode match the environment', async () => {
      const res = await postTo(appFor('scholarmancy', 'test'), makeEvent('purchase.paid'));

      expect(res.status).toBe(200);
      expect(await database.collection('subscriptions').countDocuments({})).toBe(1);
    });

    it('answers a store.ping with 200 and changes nothing', async () => {
      const body = JSON.stringify({
        id: 'rel_evt_ping',
        type: 'store.ping',
        version: 1,
        store: 'scholarmancy',
        mode: 'live',
      });

      const res = await postTo(appFor('scholarmancy', 'live'), body);

      expect(res.status).toBe(200);
      expect(res.body.ping).toBe(true);
      expect(await database.collection('webhook_events').countDocuments({})).toBe(0);
    });
  });

  describe('durability and store state', () => {
    it('processes the relay retry when the first delivery failed', async () => {
      const body = makeEvent('subscription.renewed', {
        id: 'evt_retry_after_failure',
        paymentId: 'pay_retry',
      });
      const spy = jest
        .spyOn(SubscriptionRepository.prototype, 'create')
        .mockRejectedValueOnce(new Error('transient write failure'));

      const first = await post(body);
      spy.mockRestore();
      const retry = await post(body);

      expect(first.status).toBe(500);
      expect(retry.status).toBe(200);
      expect(retry.body.deduped).toBeUndefined();
      const sub = await database.collection('subscriptions').findOne({ userId: USERS.buyer });
      expect(sub!['plan']).toBe('starter');
    });

    it('records money for an unknown buyer as an orphan for an admin to settle', async () => {
      const unknown = new ObjectId().toHexString();

      const res = await post(
        makeEvent('subscription.renewed', { userId: unknown, paymentId: 'pay_orphan' })
      );

      expect(res.status).toBe(200);
      const orphan = await database
        .collection('billing_orphans')
        .findOne({ paymentRef: 'pay_orphan' });
      expect(orphan!['reason']).toBe('buyer is not a Scholarmancy user');
      expect(orphan!['resolved']).toBe(false);
    });

    it('grants nothing for an incomplete start, then activates when the store reports it active', async () => {
      await post(
        makeEvent('subscription.started', {
          userId: USERS.family,
          code: 'NOCTU-SCHOLARMANCY-FAMILY-MONTHLY',
          subscriptionId: 'sub_incomplete',
          subscription: { status: 'incomplete' },
        })
      );
      expect(
        await database.collection('subscriptions').findOne({ userId: USERS.family })
      ).toBeNull();

      await post(
        makeEvent('subscription.changed', {
          userId: USERS.family,
          code: 'NOCTU-SCHOLARMANCY-FAMILY-MONTHLY',
          subscriptionId: 'sub_incomplete',
          subscription: { status: 'active', currentPeriodEnd: '2099-01-01T00:00:00Z' },
        })
      );
      const sub = await database.collection('subscriptions').findOne({ userId: USERS.family });
      expect(sub!['plan']).toBe('family');
      expect(sub!['status']).toBe('active');
    });

    it('never revives a store subscription that was cancelled before its start arrived', async () => {
      await post(
        makeEvent('subscription.canceled', {
          userId: USERS.cancel,
          subscriptionId: 'sub_out_of_order',
        })
      );
      await post(
        makeEvent('subscription.started', {
          userId: USERS.cancel,
          code: 'NOCTU-SCHOLARMANCY-PREMIUM-MONTHLY',
          subscriptionId: 'sub_out_of_order',
          subscription: { status: 'active' },
        })
      );

      const sub = await new SubscriptionRepository(database).findByUserId(USERS.cancel);
      expect(sub!.status).toBe('cancelled');
      expect(sub!.effectivePlan()).toBe('free');
    });

    it('stores the trial end the store reports, so the trial actually ends', async () => {
      await post(
        makeEvent('subscription.started', {
          userId: USERS.scheduled,
          paymentId: null,
          amountCents: 0,
          subscription: {
            status: 'trialing',
            trialEnd: '2020-01-01T00:00:00Z',
            currentPeriodEnd: '2020-01-01T00:00:00Z',
          },
        })
      );

      const sub = await new SubscriptionRepository(database).findByUserId(USERS.scheduled);
      expect(sub!.status).toBe('trialing');
      expect(sub!.effectivePlan()).toBe('free');
    });

    it('takes access away on pause and gives it back on resume', async () => {
      await insertSubscription(USERS.past, 'premium');
      const repo = new SubscriptionRepository(database);

      await post(makeEvent('subscription.paused', { userId: USERS.past }));
      expect((await repo.findByUserId(USERS.past))!.effectivePlan()).toBe('free');

      await post(
        makeEvent('subscription.resumed', {
          userId: USERS.past,
          subscription: { status: 'active', currentPeriodEnd: '2099-01-01T00:00:00Z' },
        })
      );
      expect((await repo.findByUserId(USERS.past))!.effectivePlan()).toBe('premium');
    });

    it('revokes access and flags it when a dispute is lost', async () => {
      await insertSubscription(USERS.dup, 'family');

      await post(makeEvent('purchase.dispute_lost', { userId: USERS.dup, subscriptionId: null }));

      const sub = await new SubscriptionRepository(database).findByUserId(USERS.dup);
      expect(sub!.status).toBe('cancelled');
      expect(
        await database
          .collection('billing_orphans')
          .countDocuments({ reason: 'dispute lost; access revoked' })
      ).toBe(1);
    });

    it('keeps a payment for a subscription the store still counts as past due, without renewing the plan', async () => {
      await insertSubscription(USERS.past, 'starter');
      await database
        .collection('subscriptions')
        .updateOne({ userId: USERS.past }, { $set: { status: 'past_due' } });

      const res = await post(
        makeEvent('purchase.paid', {
          userId: USERS.past,
          paymentId: 'pay_behind',
          subscription: { status: 'past_due', currentPeriodEnd: '2099-01-01T00:00:00Z' },
        })
      );

      expect(res.status).toBe(200);
      const sub = await database.collection('subscriptions').findOne({ userId: USERS.past });
      expect(sub!['status']).toBe('past_due');
      const payments = await database
        .collection('payments')
        .find({ storePaymentId: 'pay_behind' })
        .toArray();
      expect(payments).toHaveLength(1);
      expect(payments[0]!['amount']).toBe(999);
    });

    it('grants no plan from a past-due payment when there is no subscription here yet', async () => {
      const res = await post(
        makeEvent('subscription.renewed', {
          userId: USERS.past,
          paymentId: 'pay_behind_new',
          subscription: { status: 'past_due' },
        })
      );

      expect(res.status).toBe(200);
      expect(await database.collection('subscriptions').countDocuments({})).toBe(0);
      expect(
        await database.collection('payments').countDocuments({ storePaymentId: 'pay_behind_new' })
      ).toBe(1);
    });

    it('records a past-due payment once when the store delivers it under two event ids', async () => {
      await insertSubscription(USERS.past, 'starter');
      const overrides = {
        userId: USERS.past,
        paymentId: 'pay_behind_twice',
        subscription: { status: 'past_due' },
      };

      await post(makeEvent('purchase.paid', { ...overrides, id: 'evt_behind_1' }));
      await post(makeEvent('subscription.renewed', { ...overrides, id: 'evt_behind_2' }));

      expect(
        await database.collection('payments').countDocuments({ storePaymentId: 'pay_behind_twice' })
      ).toBe(1);
    });
  });

  describe('event version', () => {
    it.each([
      ['a newer version', 2],
      ['no version', undefined],
      ['a version sent as text', '1'],
    ])('refuses a body with %s so the store keeps it for replay', async (_label, version) => {
      const parsed = JSON.parse(
        makeEvent('purchase.paid', { userId: USERS.buyer, id: 'evt_other_version' })
      ) as Record<string, unknown>;
      if (version === undefined) {
        delete parsed['version'];
      } else {
        parsed['version'] = version;
      }

      const res = await post(JSON.stringify(parsed));

      expect(res.status).toBe(422);
      expect(await database.collection('subscriptions').countDocuments({})).toBe(0);
      expect(await database.collection('payments').countDocuments({})).toBe(0);
      // Not remembered as handled: the replay must be processed, not deduped.
      expect(await database.collection('webhook_events').countDocuments({})).toBe(0);
    });

    it('refuses a store.ping in another version too', async () => {
      const body = JSON.stringify({
        id: 'rel_evt_ping_v2',
        type: 'store.ping',
        version: 2,
        store: 'scholarmancy',
        mode: 'test',
      });

      const res = await post(body);

      expect(res.status).toBe(422);
    });
  });
});
