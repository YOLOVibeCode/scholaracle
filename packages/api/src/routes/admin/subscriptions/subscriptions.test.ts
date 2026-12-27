import request from 'supertest';
import express, { type Express } from 'express';
import { MongoClient, ObjectId, type Db } from 'mongodb';
import { subscriptionsRouter } from './subscriptions';
import { StudentRepository, SubscriptionRepository, UserRepository } from '@scholaracle/database';
import { ExternalServiceError } from '@scholaracle/contracts';
import { createTestAdmin } from '../../../test-utils/admin-test-helper';
import { createErrorHandler } from '../../../middleware/errorHandler';

describe('Admin Subscription Routes', () => {
  let app: Express;
  let client: MongoClient;
  let database: Db;
  let adminToken: string;
  let testUserId: string;

  beforeAll(async () => {
    const uri = process.env['MONGODB_URI'] ?? 'mongodb://localhost:27017';
    client = new MongoClient(uri);
    await client.connect();
    database = client.db('scholaracle_test');

    const { token } = await createTestAdmin(database, 'test-secret', {
      email: 'sub-admin@test.com',
      password: 'AdminPass123!',
      name: 'Subscription Admin',
      role: 'admin',
    });
    adminToken = token;

    // Create test user
    const userPasswordHash = await UserRepository.hashPassword('TestPass123!');
    const user = await new UserRepository(database).create({
      email: 'subuser@test.com',
      passwordHash: userPasswordHash,
      name: 'Sub User',
    });
    testUserId = user._id!.toString();

    app = express();
    app.use(express.json());
    app.use(
      '/api/admin/subscriptions',
      subscriptionsRouter({ database, jwtSecret: 'test-secret' })
    );
    app.use(createErrorHandler());
  });

  afterAll(async () => {
    await client.close();
  });

  beforeEach(async () => {
    await database.collection('subscriptions').deleteMany({});
  });

  describe('GET /api/admin/subscriptions', () => {
    it('should list all subscriptions', async () => {
      await new SubscriptionRepository(database).create({
        userId: testUserId,
        plan: 'premium',
        status: 'active',
        currentPeriodStart: new Date(),
        currentPeriodEnd: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        billingCycle: 'monthly',
      });

      const response = await request(app)
        .get('/api/admin/subscriptions')
        .set('Authorization', `Bearer ${adminToken}`);

      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);
      expect(Array.isArray(response.body.data)).toBe(true);
    });

    it('should filter by status', async () => {
      await new SubscriptionRepository(database).create({
        userId: testUserId,
        plan: 'premium',
        status: 'active',
        currentPeriodStart: new Date(),
        currentPeriodEnd: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        billingCycle: 'monthly',
      });

      const response = await request(app)
        .get('/api/admin/subscriptions?status=active')
        .set('Authorization', `Bearer ${adminToken}`);

      expect(response.status).toBe(200);
      expect(response.body.data.length).toBeGreaterThan(0);
    });
  });

  describe('GET /api/admin/subscriptions/:id', () => {
    it('should get subscription details', async () => {
      const sub = await new SubscriptionRepository(database).create({
        userId: testUserId,
        plan: 'premium',
        status: 'active',
        currentPeriodStart: new Date(),
        currentPeriodEnd: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        billingCycle: 'monthly',
      });

      const response = await request(app)
        .get(`/api/admin/subscriptions/${sub._id!.toString()}`)
        .set('Authorization', `Bearer ${adminToken}`);

      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);
      expect(response.body.data.plan).toBe('premium');
    });
  });

  describe('PUT /api/admin/subscriptions/:id/plan', () => {
    it('should change subscription plan', async () => {
      await new SubscriptionRepository(database).create({
        userId: testUserId,
        plan: 'starter',
        status: 'active',
        currentPeriodStart: new Date(),
        currentPeriodEnd: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        billingCycle: 'monthly',
      });

      const response = await request(app)
        .put(`/api/admin/subscriptions/${testUserId}/plan`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ plan: 'premium' });

      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);
      expect(response.body.data.plan).toBe('premium');
    });
  });

  describe('POST /api/admin/subscriptions/:id/cancel', () => {
    it('should cancel subscription', async () => {
      await new SubscriptionRepository(database).create({
        userId: testUserId,
        plan: 'premium',
        status: 'active',
        currentPeriodStart: new Date(),
        currentPeriodEnd: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        billingCycle: 'monthly',
      });

      const response = await request(app)
        .post(`/api/admin/subscriptions/${testUserId}/cancel`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ reason: 'Customer request' });

      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);
      expect(response.body.store).toBe('none');
    });

    describe('a subscription the store holds', () => {
      function appWithStore(cancelClient?: { cancelSubscription: jest.Mock }): Express {
        const storeClient = cancelClient
          ? { getPurchases: jest.fn(), changePlan: jest.fn(), ...cancelClient }
          : undefined;
        const withStore = express();
        withStore.use(express.json());
        withStore.use(
          '/api/admin/subscriptions',
          subscriptionsRouter({
            database,
            jwtSecret: 'test-secret',
            ...(storeClient ? { storeClient } : {}),
          })
        );
        withStore.use(createErrorHandler());
        return withStore;
      }

      async function givenStorePlan(status: 'active' | 'cancelled' = 'active'): Promise<void> {
        await new SubscriptionRepository(database).create({
          userId: testUserId,
          plan: 'family',
          status,
          currentPeriodStart: new Date(),
          currentPeriodEnd: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
          billingCycle: 'monthly',
          storeSubscriptionId: 'sub_store_admin_1',
        });
      }

      const cancel = (target: Express): request.Test =>
        request(target)
          .post(`/api/admin/subscriptions/${testUserId}/cancel`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ reason: 'Customer request' });

      const planStatus = async (): Promise<string | undefined> =>
        (await new SubscriptionRepository(database).findByUserId(testUserId))?.status;

      it('tells the store to cancel now, then cancels here', async () => {
        await givenStorePlan();
        const storeClient = {
          cancelSubscription: jest
            .fn()
            .mockResolvedValue({ cancelAtPeriodEnd: false, currentPeriodEnd: null }),
        };

        const response = await cancel(appWithStore(storeClient));

        expect(response.status).toBe(200);
        expect(response.body.store).toBe('cancelled');
        expect(storeClient.cancelSubscription).toHaveBeenCalledWith('sub_store_admin_1', {
          atPeriodEnd: false,
        });
        expect(await planStatus()).toBe('cancelled');
        const audit = await database
          .collection('audit_logs')
          .findOne({ action: 'subscription:cancel', entityId: testUserId }, { sort: { _id: -1 } });
        expect(audit?.['metadata']).toEqual({ store: 'cancelled' });
      });

      it('changes nothing here when the store fails, so the admin can try again', async () => {
        await givenStorePlan();
        const storeClient = {
          cancelSubscription: jest.fn().mockRejectedValue(
            new ExternalServiceError('Store 502 PROVIDER_UNAVAILABLE: retry shortly', {
              status: 502,
            })
          ),
        };

        const response = await cancel(appWithStore(storeClient));

        expect(response.status).toBe(502);
        expect(await planStatus()).toBe('active');
      });

      it('cancels here when the store answers it has already ended the subscription', async () => {
        await givenStorePlan();
        const storeClient = {
          cancelSubscription: jest
            .fn()
            .mockRejectedValue(
              new ExternalServiceError('Store 404 NOT_FOUND: Not found.', { status: 404 })
            ),
        };

        const response = await cancel(appWithStore(storeClient));

        expect(response.status).toBe(200);
        expect(response.body.store).toBe('already-ended');
        expect(await planStatus()).toBe('cancelled');
      });

      it('reaches the store for a plan cancelled here earlier without it', async () => {
        await givenStorePlan('cancelled');
        const storeClient = {
          cancelSubscription: jest
            .fn()
            .mockResolvedValue({ cancelAtPeriodEnd: false, currentPeriodEnd: null }),
        };

        const response = await cancel(appWithStore(storeClient));

        expect(response.status).toBe(200);
        expect(response.body.store).toBe('cancelled');
        expect(storeClient.cancelSubscription).toHaveBeenCalledTimes(1);
      });

      it('refuses on a server with no store keys instead of cancelling here only', async () => {
        await givenStorePlan();

        const response = await cancel(appWithStore());

        expect(response.status).toBe(502);
        expect(await planStatus()).toBe('active');
      });
    });
  });

  describe('POST /api/admin/subscriptions/:id/reactivate', () => {
    it('should reactivate subscription', async () => {
      await new SubscriptionRepository(database).create({
        userId: testUserId,
        plan: 'premium',
        status: 'cancelled',
        currentPeriodStart: new Date(),
        currentPeriodEnd: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        billingCycle: 'monthly',
        cancelledAt: new Date(),
      });

      const response = await request(app)
        .post(`/api/admin/subscriptions/${testUserId}/reactivate`)
        .set('Authorization', `Bearer ${adminToken}`);

      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);
    });
  });

  describe('plan change and reactivate of a subscription the store holds', () => {
    const REF = 'sub_store_admin_2';
    const storeClient = {
      cancelSubscription: jest.fn(),
      getPurchases: jest.fn(),
      changePlan: jest.fn(),
    };

    function appWith(hasStore = true): Express {
      const target = express();
      target.use(express.json());
      target.use(
        '/api/admin/subscriptions',
        subscriptionsRouter({
          database,
          jwtSecret: 'test-secret',
          ...(hasStore ? { storeClient } : {}),
        })
      );
      target.use(createErrorHandler());
      return target;
    }

    async function given(fields: Record<string, unknown> = {}): Promise<void> {
      await new SubscriptionRepository(database).create({
        userId: testUserId,
        plan: 'starter',
        status: 'active',
        currentPeriodStart: new Date(),
        currentPeriodEnd: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        billingCycle: 'annual',
        storeSubscriptionId: REF,
        ...fields,
      });
    }

    function storeRow(fields: Record<string, unknown>): Record<string, unknown> {
      return {
        subscriptionRef: REF,
        paymentRef: null,
        status: 'paid',
        subscriptionStatus: 'active',
        planKey: 'starter-annual',
        ...fields,
      };
    }

    function storeHolds(subscriptionStatus: string, fields: Record<string, unknown> = {}): void {
      storeClient.getPurchases.mockResolvedValue([storeRow({ subscriptionStatus, ...fields })]);
    }

    const changePlan = (plan: string, target = appWith()): request.Test =>
      request(target)
        .put(`/api/admin/subscriptions/${testUserId}/plan`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ plan });

    const reactivate = (target = appWith()): request.Test =>
      request(target)
        .post(`/api/admin/subscriptions/${testUserId}/reactivate`)
        .set('Authorization', `Bearer ${adminToken}`);

    const row = () => new SubscriptionRepository(database).findByUserId(testUserId);

    beforeEach(() => {
      jest.resetAllMocks();
      storeClient.changePlan.mockResolvedValue({
        status: 'active',
        planKey: 'family-annual',
        pendingPlanKey: null,
        currentPeriodEnd: '2027-06-01T00:00:00.000Z',
        effective: 'now',
      });
    });

    it('changes the plan at the store, on the same billing cycle, then here', async () => {
      await given();
      storeHolds('active');

      const response = await changePlan('family');

      expect(response.status).toBe(200);
      expect(response.body.store).toBe('now');
      expect(storeClient.changePlan).toHaveBeenCalledWith(REF, { plan: 'family-annual' });
      const updated = await row();
      expect(updated?.plan).toBe('family');
      expect(updated?.currentPeriodEnd.toISOString()).toBe('2027-06-01T00:00:00.000Z');
      const audit = await database
        .collection('audit_logs')
        .findOne({ action: 'subscription:upgrade', entityId: testUserId }, { sort: { _id: -1 } });
      expect(audit?.['metadata']).toEqual({ store: 'now' });
      expect(audit?.['changes'][0]).toMatchObject({ oldValue: 'starter', newValue: 'family' });
    });

    it('leaves the plan here alone when the store will change it later', async () => {
      await given();
      storeHolds('active');
      storeClient.changePlan.mockResolvedValue({
        status: 'active',
        planKey: 'starter-annual',
        pendingPlanKey: 'family-annual',
        currentPeriodEnd: null,
        effective: 'next_period',
      });

      const response = await changePlan('family');

      expect(response.body.store).toBe('next_period');
      expect((await row())?.plan).toBe('starter');
    });

    it('changes nothing here when the store fails', async () => {
      await given();
      storeHolds('active');
      storeClient.changePlan.mockRejectedValue(
        new ExternalServiceError('Store 502 PROVIDER_UNAVAILABLE: retry', { status: 502 })
      );

      expect((await changePlan('family')).status).toBe(502);
      expect((await row())?.plan).toBe('starter');
    });

    it('does not change the store again when it already has the plan', async () => {
      await given();
      storeHolds('active', { planKey: 'family-annual' });

      expect((await changePlan('family')).status).toBe(200);
      expect(storeClient.changePlan).not.toHaveBeenCalled();
      expect((await row())?.plan).toBe('family');
    });

    it('changes only the row here when the recorded store plan has ended (a coupon trial)', async () => {
      await given({ status: 'trialing' });
      storeHolds('canceled', { status: 'ended' });

      const response = await changePlan('family');

      expect(response.body.store).toBe('none');
      expect(storeClient.changePlan).not.toHaveBeenCalled();
      expect((await row())?.plan).toBe('family');
    });

    it.each([
      ['to free', 'free', 'active', {}, {}],
      ['while past due at the store', 'family', 'past_due', {}, {}],
      ['once refunded and still running', 'family', 'active', {}, { status: 'refunded' }],
      ['during a dispute', 'family', 'active', {}, { status: 'disputed' }],
      ['when set to cancel', 'family', 'active', { cancelAtPeriodEnd: true }, {}],
      ['when cancelled here only', 'family', 'active', { status: 'cancelled' }, {}],
      ['the store does not know', 'family', 'active', {}, { subscriptionRef: 'sub_other' }],
    ])('refuses a plan change %s', async (_name, plan, status, fields, atStore) => {
      await given(fields);
      storeHolds(status, atStore);

      expect((await changePlan(plan)).status).toBe(409);
      expect(storeClient.changePlan).not.toHaveBeenCalled();
      expect((await row())?.plan).toBe('starter');
    });

    describe('with students on the account', () => {
      const students = async (count: number, ownerId = testUserId): Promise<void> => {
        for (let i = 0; i < count; i++) {
          await database.collection('students').insertOne({
            userId: new ObjectId(ownerId),
            name: `Student ${i + 1}`,
            grade: 7,
            sharedWith:
              ownerId === testUserId
                ? []
                : [
                    {
                      userId: testUserId,
                      email: 'subuser@test.com',
                      status: 'accepted',
                    },
                  ],
          });
        }
      };

      beforeEach(() => database.collection('students').deleteMany({}));
      afterAll(() => database.collection('students').deleteMany({}));

      it('refuses a store plan with room for fewer students, before the store changes', async () => {
        await given({ plan: 'family' });
        storeHolds('active', { planKey: 'family-annual' });
        await students(2);

        const response = await changePlan('starter');

        expect(response.status).toBe(409);
        expect(JSON.stringify(response.body)).toContain(
          'This customer has 2 students and the starter plan allows 1. Nothing was changed.'
        );
        expect(storeClient.changePlan).not.toHaveBeenCalled();
        expect((await row())?.plan).toBe('family');
      });

      it.each(['starter', 'free'])('refuses %s for a plan the store never billed', async (plan) => {
        await given({ plan: 'family', storeSubscriptionId: undefined });
        await students(2);

        expect((await changePlan(plan)).status).toBe(409);
        expect((await row())?.plan).toBe('family');
      });

      it.each([
        ['exactly as many students as the plan allows', 'premium', 2],
        ['any number on a plan with no limit', 'enterprise', 6],
      ])('allows %s', async (_name, plan, count) => {
        await given({ plan: 'family', storeSubscriptionId: undefined });
        await students(count);

        expect((await changePlan(plan)).status).toBe(200);
        expect((await row())?.plan).toBe(plan);
      });

      it('does not count students another family shares with the customer', async () => {
        await given({ plan: 'family', storeSubscriptionId: undefined });
        await students(1);
        await students(3, new ObjectId().toString());
        expect(await new StudentRepository(database).findByUserId(testUserId)).toHaveLength(4);

        expect((await changePlan('starter')).status).toBe(200);
      });

      it('lets the row here catch up with a smaller plan the store already bills', async () => {
        await given({ plan: 'family' });
        storeHolds('active', { planKey: 'starter-annual' });
        await students(2);

        expect((await changePlan('starter')).status).toBe(200);
        expect(storeClient.changePlan).not.toHaveBeenCalled();
        expect((await row())?.plan).toBe('starter');
      });
    });

    it('refuses both while the store bills another subscription for the customer', async () => {
      await given({ status: 'cancelled' });
      storeClient.getPurchases.mockResolvedValue([
        storeRow({ subscriptionRef: 'sub_newer' }),
        storeRow({ status: 'ended', subscriptionStatus: 'canceled' }),
      ]);

      expect((await changePlan('family')).status).toBe(409);
      expect((await reactivate()).status).toBe(409);
      expect((await row())?.status).toBe('cancelled');
    });

    it('refuses a plan that does not exist', async () => {
      await given();
      expect((await changePlan('platinum')).status).toBe(400);
    });

    it('refuses both on a server with no store keys', async () => {
      await given({ status: 'cancelled' });
      expect((await changePlan('family', appWith(false))).status).toBe(502);
      expect((await reactivate(appWith(false))).status).toBe(502);
      expect((await row())?.status).toBe('cancelled');
    });

    it('refuses to reactivate a subscription the store has ended', async () => {
      await given({ status: 'cancelled' });
      storeHolds('canceled');

      const response = await reactivate();

      expect(response.status).toBe(409);
      expect(response.body.error).toContain('buy a plan again');
      expect((await row())?.status).toBe('cancelled');
    });

    it('reactivates a plan the store still bills, as the plan being paid for', async () => {
      await given({ status: 'cancelled', cancelledAt: new Date() });
      storeHolds('active', { planKey: 'premium-monthly' });

      const response = await reactivate();

      expect(response.status).toBe(200);
      expect(response.body.store).toBe('running');
      const updated = await row();
      expect(updated?.status).toBe('active');
      expect(updated?.plan).toBe('premium');
      expect(updated?.billingCycle).toBe('monthly');
    });

    it.each([
      ['past due at the store', 'cancelled', 'past_due'],
      ['not cancelled here', 'past_due', 'active'],
    ])('refuses to reactivate a subscription %s', async (_name, here, atStore) => {
      await given({ status: here });
      storeHolds(atStore);

      expect((await reactivate()).status).toBe(409);
      expect((await row())?.status).toBe(here);
    });

    it('changes nothing when the store cannot be asked', async () => {
      await given({ status: 'cancelled' });
      storeClient.getPurchases.mockRejectedValue(
        new ExternalServiceError('Store 503', { status: 503 })
      );

      expect((await reactivate()).status).toBe(502);
      expect((await row())?.status).toBe('cancelled');
    });
  });

  describe('POST /api/admin/subscriptions/:id/extend-trial', () => {
    it('should extend trial period', async () => {
      await new SubscriptionRepository(database).create({
        userId: testUserId,
        plan: 'starter',
        status: 'trialing',
        currentPeriodStart: new Date(),
        currentPeriodEnd: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
        billingCycle: 'monthly',
      });

      const response = await request(app)
        .post(`/api/admin/subscriptions/${testUserId}/extend-trial`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ days: 7, reason: 'Support extension' });

      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);
    });

    it('should require reason', async () => {
      await new SubscriptionRepository(database).create({
        userId: testUserId,
        plan: 'starter',
        status: 'trialing',
        currentPeriodStart: new Date(),
        currentPeriodEnd: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
        billingCycle: 'monthly',
      });

      const response = await request(app)
        .post(`/api/admin/subscriptions/${testUserId}/extend-trial`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ days: 7 });

      expect(response.status).toBe(400);
      expect(response.body.error).toContain('reason');
      expect(response.body.code).toBe('VALIDATION_ERROR');
    });
  });
});
