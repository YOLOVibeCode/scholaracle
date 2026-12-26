/**
 * DELETE /api/account stops the store billing the buyer before anything is removed.
 * Real auth and account routers on the test MongoDB; the store client is a double.
 */

import request from 'supertest';
import express, { type Express } from 'express';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MongoClient, ObjectId, type Db } from 'mongodb';
import { AuthService } from '@scholaracle/auth';
import { SubscriptionRepository } from '@scholaracle/database';
import { ExternalServiceError } from '@scholaracle/contracts';
import { createAccountRouter, SUBSCRIPTION_NOT_CANCELLED_MESSAGE } from './account';
import { authMiddleware } from '../../middleware/auth';
import { createErrorHandler } from '../../middleware/errorHandler';
import type { IStoreEntitlements } from '../../services/noctusoft-store/NoctusoftStoreClient';

const PASSWORD = 'DeleteStore123!';
const NOTHING_HELD: IStoreEntitlements = {
  active: false,
  status: null,
  planKey: null,
  subscriptionRef: null,
};

interface IStoreDouble {
  readonly cancelSubscription: jest.Mock;
  readonly getEntitlements: jest.Mock;
}

describe('account deletion cancels the store subscription first', () => {
  jest.setTimeout(120_000);
  let client: MongoClient;
  let database: Db;
  let authService: AuthService;
  let subscriptions: SubscriptionRepository;
  let emailCounter = 0;

  beforeAll(async () => {
    const uri = process.env['MONGODB_URI'] ?? 'mongodb://localhost:27017';
    client = new MongoClient(uri);
    await client.connect();
    database = client.db('scholaracle_test_account_deletion_store');
    authService = new AuthService(database, 'test-secret');
    subscriptions = new SubscriptionRepository(database);
  });

  afterAll(async () => {
    await database.dropDatabase();
    await client.close();
  });

  function storeDouble(held: IStoreEntitlements = NOTHING_HELD): IStoreDouble {
    return {
      cancelSubscription: jest
        .fn()
        .mockResolvedValue({ cancelAtPeriodEnd: false, currentPeriodEnd: null }),
      getEntitlements: jest.fn().mockResolvedValue(held),
    };
  }

  function appWith(store?: IStoreDouble): Express {
    const app = express();
    app.use(express.json());
    app.use(
      '/api/account',
      authMiddleware(authService),
      createAccountRouter({
        database,
        baseUrl: 'http://test.example',
        ...(store ? { storeClient: store } : {}),
      })
    );
    app.use(createErrorHandler());
    return app;
  }

  async function signedInParent(): Promise<{ token: string; userId: string }> {
    emailCounter += 1;
    const email = `delete-store-${emailCounter}@test.com`;
    const reg = await authService.register(email, PASSWORD, 'Parent');
    const login = await authService.login(email, PASSWORD);
    if (!reg.user?.id || !login.token) {
      throw new Error('could not sign the test parent in');
    }
    return { token: login.token, userId: reg.user.id };
  }

  async function givenPlan(
    userId: string,
    status: 'active' | 'trialing' | 'past_due' | 'paused' | 'cancelled',
    storeSubscriptionId?: string
  ): Promise<void> {
    await subscriptions.create({
      userId,
      plan: 'family',
      status,
      currentPeriodStart: new Date(),
      currentPeriodEnd: new Date(Date.now() + 20 * 86_400_000),
      billingCycle: 'monthly',
      ...(storeSubscriptionId ? { storeSubscriptionId } : {}),
    });
  }

  const deleteAccount = (app: Express, token: string, password = PASSWORD): request.Test =>
    request(app).delete('/api/account').set('Authorization', `Bearer ${token}`).send({ password });

  const userExists = async (userId: string): Promise<boolean> =>
    (await database.collection('users').countDocuments({ _id: new ObjectId(userId) })) === 1;

  it('cancels a running store subscription now, then deletes the account', async () => {
    const { token, userId } = await signedInParent();
    await givenPlan(userId, 'active', 'sub_store_delete_1');
    const store = storeDouble();

    const res = await deleteAccount(appWith(store), token);

    expect(res.status).toBe(200);
    expect(store.cancelSubscription).toHaveBeenCalledTimes(1);
    expect(store.cancelSubscription).toHaveBeenCalledWith('sub_store_delete_1', {
      atPeriodEnd: false,
    });
    expect(await userExists(userId)).toBe(false);
    expect(await subscriptions.findByUserId(userId)).toBeNull();
  });

  it.each(['trialing', 'past_due', 'paused'] as const)(
    'cancels a %s store subscription too: the store could bill it again',
    async (status) => {
      const { token, userId } = await signedInParent();
      await givenPlan(userId, status, `sub_store_${status}`);
      const store = storeDouble();

      const res = await deleteAccount(appWith(store), token);

      expect(res.status).toBe(200);
      expect(store.cancelSubscription).toHaveBeenCalledWith(`sub_store_${status}`, {
        atPeriodEnd: false,
      });
    }
  );

  it('deletes nothing when the store cannot be told, and says to try again', async () => {
    const { token, userId } = await signedInParent();
    await givenPlan(userId, 'active', 'sub_store_down');
    const store = storeDouble();
    store.cancelSubscription.mockRejectedValue(
      new ExternalServiceError('Store 502 PROVIDER_UNAVAILABLE: retry shortly', { status: 502 })
    );

    const res = await deleteAccount(appWith(store), token);

    expect(res.status).toBe(502);
    expect(res.body.error).toBe(SUBSCRIPTION_NOT_CANCELLED_MESSAGE);
    expect(await userExists(userId)).toBe(true);
    expect((await subscriptions.findByUserId(userId))?.status).toBe('active');
  });

  it('deletes the account when the store answers the subscription has already ended', async () => {
    const { token, userId } = await signedInParent();
    await givenPlan(userId, 'active', 'sub_store_gone');
    const store = storeDouble();
    store.cancelSubscription.mockRejectedValue(
      new ExternalServiceError('Store 404 NOT_FOUND: Not found.', { status: 404 })
    );

    const res = await deleteAccount(appWith(store), token);

    expect(res.status).toBe(200);
    expect(await userExists(userId)).toBe(false);
  });

  it('cancels a subscription the store still holds though it reads as cancelled here', async () => {
    // Cancelled here only (an admin cancel before the store was told): the store bills on.
    const { token, userId } = await signedInParent();
    await givenPlan(userId, 'cancelled', 'sub_store_local_only');
    const store = storeDouble({
      active: true,
      status: 'active',
      planKey: 'family-monthly',
      subscriptionRef: 'sub_store_local_only',
    });

    const res = await deleteAccount(appWith(store), token);

    expect(res.status).toBe(200);
    expect(store.cancelSubscription).toHaveBeenCalledWith('sub_store_local_only', {
      atPeriodEnd: false,
    });
  });

  it('cancels a subscription only the store knows of (its start never arrived here)', async () => {
    const { token, userId } = await signedInParent();
    const store = storeDouble({
      active: true,
      status: 'active',
      planKey: 'starter-monthly',
      subscriptionRef: 'sub_store_unrecorded',
    });

    const res = await deleteAccount(appWith(store), token);

    expect(res.status).toBe(200);
    expect(store.getEntitlements).toHaveBeenCalledWith(userId);
    expect(store.cancelSubscription).toHaveBeenCalledWith('sub_store_unrecorded', {
      atPeriodEnd: false,
    });
  });

  it('cancels both when the store holds a different subscription from the one recorded', async () => {
    const { token, userId } = await signedInParent();
    await givenPlan(userId, 'active', 'sub_store_recorded');
    const store = storeDouble({
      active: true,
      status: 'active',
      planKey: 'family-monthly',
      subscriptionRef: 'sub_store_second',
    });

    const res = await deleteAccount(appWith(store), token);

    expect(res.status).toBe(200);
    const cancelled = store.cancelSubscription.mock.calls.map((call) => call[0] as string).sort();
    expect(cancelled).toEqual(['sub_store_recorded', 'sub_store_second']);
  });

  it('asks the store to cancel nothing it reports as ended', async () => {
    const { token, userId } = await signedInParent();
    await givenPlan(userId, 'cancelled', 'sub_store_ended');
    const store = storeDouble({
      active: false,
      status: 'canceled',
      planKey: null,
      subscriptionRef: 'sub_store_ended',
    });

    const res = await deleteAccount(appWith(store), token);

    expect(res.status).toBe(200);
    expect(store.cancelSubscription).not.toHaveBeenCalled();
    expect(await userExists(userId)).toBe(false);
  });

  it('deletes a never-paying account even when the store cannot be asked', async () => {
    const { token, userId } = await signedInParent();
    const store = storeDouble();
    store.getEntitlements.mockRejectedValue(new ExternalServiceError('Store request failed'));

    const res = await deleteAccount(appWith(store), token);

    expect(res.status).toBe(200);
    expect(store.cancelSubscription).not.toHaveBeenCalled();
    expect(await userExists(userId)).toBe(false);
  });

  it('keeps a former buyer’s account when the store cannot say whether it still bills them', async () => {
    const { token, userId } = await signedInParent();
    await givenPlan(userId, 'cancelled', 'sub_store_unknown_state');
    const store = storeDouble();
    store.getEntitlements.mockRejectedValue(new ExternalServiceError('Store request failed'));

    const res = await deleteAccount(appWith(store), token);

    expect(res.status).toBe(502);
    expect(res.body.error).toBe(SUBSCRIPTION_NOT_CANCELLED_MESSAGE);
    expect(await userExists(userId)).toBe(true);
  });

  it('leaves a coupon trial or a plan granted here to plain deletion', async () => {
    const { token, userId } = await signedInParent();
    await givenPlan(userId, 'trialing');
    const store = storeDouble();

    const res = await deleteAccount(appWith(store), token);

    expect(res.status).toBe(200);
    expect(store.cancelSubscription).not.toHaveBeenCalled();
    expect(await userExists(userId)).toBe(false);
  });

  it('does not ask the store before the password is confirmed', async () => {
    const { token, userId } = await signedInParent();
    await givenPlan(userId, 'active', 'sub_store_wrong_password');
    const store = storeDouble();

    const res = await deleteAccount(appWith(store), token, 'not-the-password');

    expect(res.status).toBe(401);
    expect(store.cancelSubscription).not.toHaveBeenCalled();
    expect(store.getEntitlements).not.toHaveBeenCalled();
    expect(await userExists(userId)).toBe(true);
  });

  describe('on a server with no store keys', () => {
    it('deletes an account with no store subscription', async () => {
      const { token, userId } = await signedInParent();

      const res = await deleteAccount(appWith(), token);

      expect(res.status).toBe(200);
      expect(await userExists(userId)).toBe(false);
    });

    it('keeps an account whose store subscription it could not cancel', async () => {
      const { token, userId } = await signedInParent();
      await givenPlan(userId, 'active', 'sub_store_no_keys');

      const res = await deleteAccount(appWith(), token);

      expect(res.status).toBe(502);
      expect(await userExists(userId)).toBe(true);
    });
  });

  it('is given the store client by the server', () => {
    // The route can only cancel through a store client the server hands it.
    const server = readFileSync(resolve(__dirname, '../../server.ts'), 'utf8');
    const start = server.indexOf('createAccountRouter({');
    const wiring = server.slice(start, server.indexOf('})\n', start));
    expect(start).toBeGreaterThan(-1);
    expect(wiring).toContain('storeClient');
    expect(server.indexOf('new NoctusoftStoreClient(storeConfig)')).toBeLessThan(start);
  });
});
