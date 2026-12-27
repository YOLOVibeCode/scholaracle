import request from 'supertest';
import express, { type Express } from 'express';
import { MongoClient, ObjectId, type Db } from 'mongodb';
import { SubscriptionRepository, UserRepository } from '@scholaracle/database';
import { ExternalServiceError } from '@scholaracle/contracts';
import { customersRouter } from './customers';
import { createTestAdmin } from '../../../test-utils/admin-test-helper';
import { createErrorHandler } from '../../../middleware/errorHandler';

describe('Admin bulk plan change of store-billed customers', () => {
  let app: Express;
  let client: MongoClient;
  let database: Db;
  let adminToken: string;
  const storeClient = { getPurchases: jest.fn(), changePlan: jest.fn() };

  beforeAll(async () => {
    client = new MongoClient(process.env['MONGODB_URI'] ?? 'mongodb://localhost:27017');
    await client.connect();
    database = client.db('scholaracle_test_bulk_plan_store');
    await database.dropDatabase();
    adminToken = (
      await createTestAdmin(database, 'test-secret', {
        email: 'bulk-admin@test.com',
        password: 'AdminPass123!',
        name: 'Bulk Admin',
        role: 'admin',
      })
    ).token;
    app = express();
    app.use(express.json());
    app.use(
      '/api/admin/customers',
      customersRouter({ database, jwtSecret: 'test-secret', storeClient })
    );
    app.use(createErrorHandler());
  });

  afterAll(async () => {
    await database.dropDatabase();
    await client.close();
  });

  async function givenCustomer(name: string): Promise<string> {
    const user = await new UserRepository(database).create({
      email: `${name}@test.com`,
      passwordHash: 'not-a-real-hash',
      name,
    });
    const userId = user._id!.toString();
    await new SubscriptionRepository(database).create({
      userId,
      plan: 'starter',
      status: 'active',
      currentPeriodStart: new Date(),
      currentPeriodEnd: new Date(Date.now() + 86_400_000),
      billingCycle: 'monthly',
      storeSubscriptionId: `ref-${name}`,
    });
    return userId;
  }

  it('changes each plan at the store, and one refusal does not stop the others', async () => {
    const refused = await givenCustomer('refused');
    const changed = await givenCustomer('changed');
    storeClient.getPurchases.mockImplementation((userId: string) =>
      Promise.resolve([
        {
          status: 'paid',
          subscriptionStatus: 'active',
          planKey: 'starter-monthly',
          subscriptionRef: userId === refused ? 'ref-refused' : 'ref-changed',
        },
      ])
    );
    storeClient.changePlan.mockImplementation((ref: string) =>
      ref === 'ref-refused'
        ? Promise.reject(new ExternalServiceError('Store 402 CARD_DECLINED', { status: 402 }))
        : Promise.resolve({
            status: 'active',
            planKey: 'family-monthly',
            pendingPlanKey: null,
            currentPeriodEnd: null,
            effective: 'now',
          })
    );

    const response = await request(app)
      .post('/api/admin/customers/bulk-action')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'change_plan', plan: 'family', customerIds: [refused, changed] });

    expect(response.status).toBe(200);
    expect(response.body.results).toEqual([
      { id: refused, success: false, error: 'Store 402 CARD_DECLINED' },
      { id: changed, success: true },
    ]);
    const plans = new SubscriptionRepository(database);
    expect((await plans.findByUserId(refused))?.plan).toBe('starter');
    expect((await plans.findByUserId(changed))?.plan).toBe('family');
  });

  it('refuses only the customer with more students than the plan allows', async () => {
    const tooMany = await givenCustomer('too-many');
    const fits = await givenCustomer('fits');
    await database.collection('students').insertMany(
      [tooMany, tooMany, tooMany, fits, fits].map((owner, i) => ({
        userId: new ObjectId(owner),
        name: `Student ${i + 1}`,
        grade: 7,
        sharedWith: [],
      }))
    );
    storeClient.getPurchases.mockImplementation((userId: string) =>
      Promise.resolve([
        {
          status: 'paid',
          subscriptionStatus: 'active',
          planKey: 'starter-monthly',
          subscriptionRef: userId === fits ? 'ref-fits' : 'ref-too-many',
        },
      ])
    );
    storeClient.changePlan.mockReset();
    storeClient.changePlan.mockResolvedValue({ effective: 'now', pendingPlanKey: null });

    const response = await request(app)
      .post('/api/admin/customers/bulk-action')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'change_plan', plan: 'premium', customerIds: [tooMany, fits] });

    expect(response.body.results).toEqual([
      {
        id: tooMany,
        success: false,
        error: 'This customer has 3 students and the premium plan allows 2. Nothing was changed.',
      },
      { id: fits, success: true },
    ]);
    expect(storeClient.changePlan.mock.calls.map(([ref]) => ref)).toEqual(['ref-fits']);
  });
});
