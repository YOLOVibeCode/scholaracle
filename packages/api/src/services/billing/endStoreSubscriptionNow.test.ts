import { MongoClient, ObjectId, type Db } from 'mongodb';
import { SubscriptionRepository } from '@scholaracle/database';
import { ExternalServiceError } from '@scholaracle/contracts';
import {
  endPastDueStoreSubscription,
  endRefundedStoreSubscription,
  PAYMENT_FAILED_REASON,
  REFUNDED_REASON,
} from './endStoreSubscriptionNow';
import { activateOrRenewSubscription } from './applyBillingEntitlement';

describe('endStoreSubscriptionNow (owner rules: a failed payment or a refund ends the plan at once)', () => {
  let client: MongoClient;
  let database: Db;
  let subscriptions: SubscriptionRepository;
  const userId = new ObjectId().toHexString();

  beforeAll(async () => {
    const uri = process.env['MONGODB_URI'] ?? 'mongodb://localhost:27017';
    client = new MongoClient(uri);
    await client.connect();
    database = client.db('scholaracle_test_end_past_due');
    subscriptions = new SubscriptionRepository(database);
  });

  afterAll(async () => {
    await database.dropDatabase();
    await client.close();
  });

  beforeEach(async () => {
    await database.collection('subscriptions').deleteMany({});
    await database.collection('users').deleteMany({});
  });

  function storeClient(
    impl: (ref: string, options?: { atPeriodEnd?: boolean }) => Promise<unknown> = () =>
      Promise.resolve({ cancelAtPeriodEnd: false, currentPeriodEnd: null })
  ): { cancelSubscription: jest.Mock } {
    return { cancelSubscription: jest.fn(impl) };
  }

  async function givenStorePlan(
    status: 'active' | 'past_due' | 'trialing' = 'past_due',
    storeSubscriptionId = 'sub_store_1'
  ): Promise<void> {
    const end = new Date(Date.now() + 20 * 86_400_000);
    await subscriptions.create({
      userId,
      plan: 'family',
      status,
      currentPeriodStart: new Date(),
      currentPeriodEnd: end,
      billingCycle: 'monthly',
      storeSubscriptionId,
    });
  }

  it('ends the plan here and asks the store to cancel now, not at the period end', async () => {
    await givenStorePlan('past_due');
    const store = storeClient();

    const outcome = await endPastDueStoreSubscription(
      { database, storeClient: store },
      { userId, storeSubscriptionId: 'sub_store_1' }
    );

    expect(outcome).toBe('ended');
    expect(store.cancelSubscription).toHaveBeenCalledWith('sub_store_1', { atPeriodEnd: false });
    const after = await subscriptions.findByUserId(userId);
    expect(after?.status).toBe('cancelled');
    expect(after?.cancellationReason).toBe(PAYMENT_FAILED_REASON);
    expect(after?.cancelAtPeriodEnd).toBe(false);
    expect(after?.effectivePlan()).toBe('free');
  });

  it('cancels nothing when the plan was renewed after the payment failed', async () => {
    await givenStorePlan('active');
    const store = storeClient();

    const outcome = await endPastDueStoreSubscription(
      { database, storeClient: store },
      {
        userId,
        storeSubscriptionId: 'sub_store_1',
        failedAt: new Date(Date.now() - 3_600_000),
      }
    );

    expect(outcome).toBe('paid-since');
    expect(store.cancelSubscription).not.toHaveBeenCalled();
    expect((await subscriptions.findByUserId(userId))?.status).toBe('active');
  });

  it('ends a running plan whose payment failed after its last change', async () => {
    await givenStorePlan('active');
    const store = storeClient();

    const outcome = await endPastDueStoreSubscription(
      { database, storeClient: store },
      { userId, storeSubscriptionId: 'sub_store_1', failedAt: new Date(Date.now() + 1_000) }
    );

    expect(outcome).toBe('ended');
    expect((await subscriptions.findByUserId(userId))?.status).toBe('cancelled');
  });

  it('ends a store trial whose first payment failed', async () => {
    await givenStorePlan('trialing');
    const outcome = await endPastDueStoreSubscription(
      { database, storeClient: storeClient() },
      { userId, storeSubscriptionId: 'sub_store_1' }
    );
    expect(outcome).toBe('ended');
    expect((await subscriptions.findByUserId(userId))?.status).toBe('cancelled');
  });

  it('uses the recorded store subscription when the event names none', async () => {
    await givenStorePlan('active');
    const store = storeClient();
    await endPastDueStoreSubscription(
      { database, storeClient: store },
      { userId, storeSubscriptionId: null }
    );
    expect(store.cancelSubscription).toHaveBeenCalledWith('sub_store_1', { atPeriodEnd: false });
    expect((await subscriptions.findByUserId(userId))?.status).toBe('cancelled');
  });

  it('a second delivery keeps the first end time and cancels again harmlessly', async () => {
    await givenStorePlan('past_due');
    const store = storeClient();
    await endPastDueStoreSubscription(
      { database, storeClient: store },
      { userId, storeSubscriptionId: 'sub_store_1' }
    );
    const first = (await subscriptions.findByUserId(userId))?.cancelledAt?.getTime();
    await new Promise((r) => setTimeout(r, 5));
    await endPastDueStoreSubscription(
      { database, storeClient: store },
      { userId, storeSubscriptionId: 'sub_store_1' }
    );
    expect((await subscriptions.findByUserId(userId))?.cancelledAt?.getTime()).toBe(first);
    expect(store.cancelSubscription).toHaveBeenCalledTimes(2);
  });

  it('throws when the store fails and changes nothing here, so the event is sent again', async () => {
    await givenStorePlan('past_due');
    const store = storeClient(() =>
      Promise.reject(new ExternalServiceError('Store 503 ERROR: down', { status: 503 }))
    );
    await expect(
      endPastDueStoreSubscription(
        { database, storeClient: store },
        { userId, storeSubscriptionId: 'sub_store_1' }
      )
    ).rejects.toThrow('Store 503');
    // Still past due here: ending it while the store retries the card would leave a
    // later successful charge with no plan to revive.
    const after = await subscriptions.findByUserId(userId);
    expect(after?.status).toBe('past_due');
    expect(after?.cancellationReason ?? '').toBe('');
  });

  it('throws on a network failure too', async () => {
    await givenStorePlan('past_due');
    const store = storeClient(() =>
      Promise.reject(new ExternalServiceError('Store request failed: ECONNRESET'))
    );
    await expect(
      endPastDueStoreSubscription(
        { database, storeClient: store },
        { userId, storeSubscriptionId: 'sub_store_1' }
      )
    ).rejects.toThrow('ECONNRESET');
  });

  it.each([400, 404, 409, 410, 422])(
    'does not throw when the store answers %i (already ended or unknown there)',
    async (status) => {
      await givenStorePlan('past_due');
      const store = storeClient(() =>
        Promise.reject(new ExternalServiceError(`Store ${status} ERROR: no`, { status }))
      );
      const outcome = await endPastDueStoreSubscription(
        { database, storeClient: store },
        { userId, storeSubscriptionId: 'sub_store_1' }
      );
      expect(outcome).toBe('ended-store-refused');
      expect((await subscriptions.findByUserId(userId))?.status).toBe('cancelled');
    }
  );

  it('still ends the plan here when the server has no store client', async () => {
    await givenStorePlan('past_due');
    const outcome = await endPastDueStoreSubscription(
      { database },
      { userId, storeSubscriptionId: 'sub_store_1' }
    );
    expect(outcome).toBe('ended-without-store');
    expect((await subscriptions.findByUserId(userId))?.status).toBe('cancelled');
  });

  it('leaves a newer store plan alone and only cancels the older subscription at the store', async () => {
    await givenStorePlan('active', 'sub_store_new');
    const store = storeClient();
    const outcome = await endPastDueStoreSubscription(
      { database, storeClient: store },
      { userId, storeSubscriptionId: 'sub_store_old' }
    );
    expect(outcome).toBe('other-subscription');
    expect(store.cancelSubscription).toHaveBeenCalledWith('sub_store_old', {
      atPeriodEnd: false,
    });
    const after = await subscriptions.findByUserId(userId);
    expect(after?.status).toBe('active');
    expect(after?.cancellationReason).toBeUndefined();
  });

  it('leaves a coupon trial or admin grant (no store ref) alone', async () => {
    await subscriptions.create({
      userId,
      plan: 'premium',
      status: 'trialing',
      currentPeriodStart: new Date(),
      currentPeriodEnd: new Date(Date.now() + 86_400_000),
      trialEnd: new Date(Date.now() + 86_400_000),
      billingCycle: 'monthly',
    });
    const outcome = await endPastDueStoreSubscription(
      { database, storeClient: storeClient() },
      { userId, storeSubscriptionId: 'sub_store_1' }
    );
    expect(outcome).toBe('other-subscription');
    expect((await subscriptions.findByUserId(userId))?.status).toBe('trialing');
  });

  it('records the store subscription as ended for a buyer with no plan here, without a reason to show', async () => {
    const outcome = await endPastDueStoreSubscription(
      { database, storeClient: storeClient() },
      { userId, storeSubscriptionId: 'sub_store_1' }
    );
    expect(outcome).toBe('ended');
    const after = await subscriptions.findByUserId(userId);
    expect(after?.status).toBe('cancelled');
    expect(after?.plan).toBe('free');
    expect(after?.storeSubscriptionId).toBe('sub_store_1');
    // The billing page must not say "your Free plan ended because a payment did not go through".
    expect(after?.cancellationReason ?? '').toBe('');
  });

  it('does nothing when neither the event nor the user names a store subscription', async () => {
    const store = storeClient();
    const outcome = await endPastDueStoreSubscription(
      { database, storeClient: store },
      { userId, storeSubscriptionId: null }
    );
    expect(outcome).toBe('nothing-to-end');
    expect(store.cancelSubscription).not.toHaveBeenCalled();
  });

  it('buying again clears the reason, so the page stops saying the plan ended', async () => {
    await givenStorePlan('past_due');
    await endPastDueStoreSubscription(
      { database, storeClient: storeClient() },
      { userId, storeSubscriptionId: 'sub_store_1' }
    );
    await activateOrRenewSubscription(
      { database },
      {
        userId,
        plan: 'starter',
        billingCycle: 'monthly',
        amountCents: 999,
        currency: 'usd',
        paymentId: 'pay_2',
        storeSubscriptionId: 'sub_store_2',
        description: 'bought again',
      }
    );
    const after = await subscriptions.findByUserId(userId);
    expect(after?.status).toBe('active');
    expect(after?.cancellationReason).toBe('');
  });

  describe('a refund', () => {
    it('ends the plan now with the reason refunded, and the store cancels at once', async () => {
      await givenStorePlan('active');
      const store = storeClient();

      const outcome = await endRefundedStoreSubscription(
        { database, storeClient: store },
        { userId, storeSubscriptionId: 'sub_store_1' }
      );

      expect(outcome).toBe('ended');
      expect(store.cancelSubscription).toHaveBeenCalledWith('sub_store_1', { atPeriodEnd: false });
      const after = await subscriptions.findByUserId(userId);
      expect(after?.status).toBe('cancelled');
      expect(after?.cancellationReason).toBe(REFUNDED_REASON);
      expect(after?.effectivePlan()).toBe('free');
    });

    it('ends now a plan that was set to cancel at the period end', async () => {
      await givenStorePlan('active');
      await subscriptions.update(userId, { cancelAtPeriodEnd: true });

      await endRefundedStoreSubscription(
        { database, storeClient: storeClient() },
        { userId, storeSubscriptionId: 'sub_store_1' }
      );

      const after = await subscriptions.findByUserId(userId);
      expect(after?.status).toBe('cancelled');
      expect(after?.cancelAtPeriodEnd).toBe(false);
      expect(after?.effectivePlan()).toBe('free');
    });

    it('is not skipped for a plan that is running again, unlike a stale payment failure', async () => {
      await givenStorePlan('active');

      const outcome = await endRefundedStoreSubscription(
        { database, storeClient: storeClient() },
        { userId, storeSubscriptionId: 'sub_store_1' }
      );

      expect(outcome).toBe('ended');
    });

    it('records the refund as the reason for a plan that had ended for a missed payment', async () => {
      await givenStorePlan('past_due');
      await endPastDueStoreSubscription(
        { database, storeClient: storeClient() },
        { userId, storeSubscriptionId: 'sub_store_1' }
      );

      await endRefundedStoreSubscription(
        { database, storeClient: storeClient() },
        { userId, storeSubscriptionId: 'sub_store_1' }
      );

      expect((await subscriptions.findByUserId(userId))?.cancellationReason).toBe(REFUNDED_REASON);
    });

    it('leaves a plan granted here (no store subscription) alone', async () => {
      await subscriptions.create({
        userId,
        plan: 'family',
        status: 'active',
        currentPeriodStart: new Date(),
        currentPeriodEnd: new Date(Date.now() + 86_400_000),
        billingCycle: 'monthly',
      });
      const store = storeClient();

      const outcome = await endRefundedStoreSubscription(
        { database, storeClient: store },
        { userId, storeSubscriptionId: null }
      );

      expect(outcome).toBe('nothing-to-end');
      expect(store.cancelSubscription).not.toHaveBeenCalled();
      expect((await subscriptions.findByUserId(userId))?.status).toBe('active');
    });

    it('changes nothing here when the store fails', async () => {
      await givenStorePlan('active');
      const store = storeClient(() =>
        Promise.reject(new ExternalServiceError('Store 502 ERROR: down', { status: 502 }))
      );

      await expect(
        endRefundedStoreSubscription(
          { database, storeClient: store },
          { userId, storeSubscriptionId: 'sub_store_1' }
        )
      ).rejects.toThrow('Store 502');
      expect((await subscriptions.findByUserId(userId))?.status).toBe('active');
    });
  });
});
