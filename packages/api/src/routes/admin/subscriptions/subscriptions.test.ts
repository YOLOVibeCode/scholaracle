import request from 'supertest';
import express, { type Express } from 'express';
import { MongoClient, type Db } from 'mongodb';
import { subscriptionsRouter } from './subscriptions';
import { SubscriptionRepository, UserRepository } from '@scholaracle/database';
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
      function appWithStore(storeClient?: { cancelSubscription: jest.Mock }): Express {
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
