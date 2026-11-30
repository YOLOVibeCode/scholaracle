import request from 'supertest';
import express, { type Express } from 'express';
import { MongoClient, ObjectId, type Db } from 'mongodb';
import { AuthService } from '@scholaracle/auth';
import { householdSourcesRouter } from './householdSources';
import { createErrorHandler } from '../../middleware/errorHandler';
import { authMiddleware } from '../../middleware/auth';

describe('GET /api/household/sources', () => {
  let app: Express;
  let database: Db;
  let mongoClient: MongoClient;
  let authService: AuthService;
  let priyaToken: string;
  let julesToken: string;
  let priyaId: string;
  let julesId: string;
  let kaiId: string;
  let noorId: string;

  beforeAll(async () => {
    mongoClient = new MongoClient(process.env['MONGODB_URI'] ?? 'mongodb://localhost:27017');
    await mongoClient.connect();
    database = mongoClient.db('scholaracle_test_household_sources');
    await database.dropDatabase();

    authService = new AuthService(database, 'test-secret');
    app = express();
    app.use(express.json());
    app.use('/api/household', authMiddleware(authService), householdSourcesRouter({ database }));
    app.use(createErrorHandler());

    const priya = await authService.register(
      'household-src-priya@test.com',
      'password123',
      'Priya'
    );
    const jules = await authService.register(
      'household-src-jules@test.com',
      'password123',
      'Jules'
    );
    if (!priya.success || !priya.token || !priya.user?.id) throw new Error('priya register');
    if (!jules.success || !jules.token || !jules.user?.id) throw new Error('jules register');
    priyaToken = priya.token;
    julesToken = jules.token;
    priyaId = priya.user.id;
    julesId = jules.user.id;

    const kaiOid = new ObjectId();
    const noorOid = new ObjectId();
    kaiId = kaiOid.toHexString();
    noorId = noorOid.toHexString();
    const syncedAt = new Date('2026-11-28T16:00:00.000Z');

    await database.collection('students').insertMany([
      {
        _id: kaiOid,
        userId: new ObjectId(priyaId),
        name: 'Kai',
        studentId: 'kai-ext',
        dataSources: [
          {
            id: 'src-aeries',
            pluginId: 'aeries',
            enabled: true,
            provider: 'aeries',
            dataTypes: ['grades', 'assignments', 'calendar'],
            lastSuccessAt: syncedAt,
            lastSuccess: syncedAt,
            lastRunId: 'run-kai',
            lastSyncedByUserId: priyaId,
            lastCounts: { opsTotal: 12, coverage: { students: [] } },
            status: 'active',
          },
        ],
        sharedWith: [
          {
            userId: julesId,
            email: 'household-src-jules@test.com',
            name: 'Jules',
            role: 'parent',
            status: 'accepted',
            isAdmin: false,
            invitedAt: new Date(),
            acceptedAt: new Date(),
          },
        ],
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      {
        _id: noorOid,
        userId: new ObjectId(priyaId),
        name: 'Noor',
        studentId: 'noor-ext',
        dataSources: [
          {
            id: 'src-skyward',
            pluginId: 'skyward',
            enabled: true,
            provider: 'skyward',
            dataTypes: ['grades', 'assignments'],
            lastSuccessAt: syncedAt,
            lastSuccess: syncedAt,
            lastRunId: 'run-noor',
            lastSyncedByUserId: julesId,
            status: 'active',
          },
        ],
        sharedWith: [],
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ]);

    await database.collection('slc_sources').insertMany([
      {
        userId: priyaId,
        sourceId: 'src-aeries',
        provider: 'aeries',
        adapterId: 'aeries',
        displayName: 'Aeries (district)',
      },
      {
        userId: priyaId,
        sourceId: 'src-skyward',
        provider: 'skyward',
        adapterId: 'skyward',
        displayName: 'Skyward (district)',
      },
    ]);

    await database.collection('slc_portal_accounts').insertMany([
      {
        userId: priyaId,
        portalAccountId: 'pa-aeries',
        provider: 'aeries',
        adapterId: 'aeries',
        portalBaseUrl: 'https://aeries.example',
        institutionExternalId: 'aeries.example',
        displayName: 'Aeries login',
      },
      {
        userId: priyaId,
        portalAccountId: 'pa-skyward',
        provider: 'skyward',
        adapterId: 'skyward',
        portalBaseUrl: 'https://skyward.example',
        institutionExternalId: 'skyward.example',
        displayName: 'Skyward login',
      },
    ]);

    await database.collection('slc_bindings').insertMany([
      {
        userId: priyaId,
        portalAccountId: 'pa-aeries',
        studentId: kaiOid,
        sourceId: 'src-aeries',
        studentExternalId: 'kai-ext',
      },
      {
        userId: priyaId,
        portalAccountId: 'pa-skyward',
        studentId: noorOid,
        sourceId: 'src-skyward',
        studentExternalId: 'noor-ext',
      },
    ]);

    await database.collection('slc_runs').insertOne({
      userId: priyaId,
      actorUserId: priyaId,
      sourceId: 'src-aeries',
      runId: 'run-kai',
      status: 'committed',
    });
  });

  afterAll(async () => {
    await database.dropDatabase();
    await mongoClient.close();
  });

  it('returns the owner every child, source age, who synced, and logins', async () => {
    const res = await request(app)
      .get('/api/household/sources')
      .set('Authorization', `Bearer ${priyaToken}`)
      .expect(200);

    const names = res.body.children.map((c: { name: string }) => c.name).sort();
    expect(names).toEqual(['Kai', 'Noor']);
    const kai = res.body.children.find((c: { name: string }) => c.name === 'Kai');
    expect(kai.canManage).toBe(true);
    expect(kai.sources[0].displayName).toBe('Aeries (district)');
    expect(kai.sources[0].kind).toBe('gradebook');
    expect(kai.sources[0].lastSuccessAt).toBe('2026-11-28T16:00:00.000Z');
    expect(kai.sources[0].lastSyncedByName).toBe('Priya');
    expect(kai.viewers.map((v: { name: string }) => v.name).sort()).toEqual(['Jules', 'Priya']);

    const loginChildren = res.body.logins.flatMap((l: { children: { name: string }[] }) =>
      l.children.map((c) => c.name)
    );
    expect(loginChildren.sort()).toEqual(['Kai', 'Noor']);
  });

  it('sets needsSignIn when the last error is a mobile sign-in failure', async () => {
    await database.collection('students').updateOne(
      { _id: new ObjectId(noorId) },
      {
        $set: {
          'dataSources.0.lastError': 'LOGIN_FAILED: invalid credentials',
          'dataSources.0.status': 'error',
          'dataSources.0.lastSuccessAt': null,
          'dataSources.0.lastSuccess': null,
        },
      }
    );

    const res = await request(app)
      .get('/api/household/sources')
      .set('Authorization', `Bearer ${priyaToken}`)
      .expect(200);

    const noor = res.body.children.find((c: { name: string }) => c.name === 'Noor');
    expect(noor.sources[0].needsSignIn).toBe(true);
    expect(noor.sources[0].status).toBe('error');

    await database.collection('students').updateOne(
      { _id: new ObjectId(noorId) },
      {
        $set: {
          'dataSources.0.lastError': null,
          'dataSources.0.status': 'active',
          'dataSources.0.lastSuccessAt': new Date('2026-11-29T12:00:00.000Z'),
          'dataSources.0.lastSuccess': new Date('2026-11-29T12:00:00.000Z'),
        },
      }
    );

    const after = await request(app)
      .get('/api/household/sources')
      .set('Authorization', `Bearer ${priyaToken}`)
      .expect(200);

    const noorAfter = after.body.children.find((c: { name: string }) => c.name === 'Noor');
    expect(noorAfter.sources[0].needsSignIn).toBe(false);
    expect(noorAfter.sources[0].status).toBe('active');
  });

  it('leaves needsSignIn false for healthy sources and non-sign-in errors', async () => {
    const res = await request(app)
      .get('/api/household/sources')
      .set('Authorization', `Bearer ${priyaToken}`)
      .expect(200);

    const kai = res.body.children.find((c: { name: string }) => c.name === 'Kai');
    expect(kai.sources[0].needsSignIn).toBe(false);

    await database.collection('students').updateOne(
      { _id: new ObjectId(kaiId) },
      {
        $set: {
          'dataSources.0.lastError': 'scrape timeout',
          'dataSources.0.status': 'error',
        },
      }
    );

    const errored = await request(app)
      .get('/api/household/sources')
      .set('Authorization', `Bearer ${priyaToken}`)
      .expect(200);

    const kaiErrored = errored.body.children.find((c: { name: string }) => c.name === 'Kai');
    expect(kaiErrored.sources[0].needsSignIn).toBe(false);

    await database.collection('students').updateOne(
      { _id: new ObjectId(kaiId) },
      {
        $set: {
          'dataSources.0.lastError': null,
          'dataSources.0.status': 'active',
          'dataSources.0.lastSuccessAt': new Date('2026-11-28T16:00:00.000Z'),
        },
      }
    );
  });

  it('hides the other child from an adult who is only on one of them', async () => {
    const res = await request(app)
      .get('/api/household/sources')
      .set('Authorization', `Bearer ${julesToken}`)
      .expect(200);

    expect(res.body.children.map((c: { name: string }) => c.name)).toEqual(['Kai']);
    expect(JSON.stringify(res.body)).not.toContain('Noor');
    expect(JSON.stringify(res.body)).not.toContain('Skyward');
    const kai = res.body.children[0] as { canManage: boolean; studentId: string };
    expect(kai.canManage).toBe(false);
    expect(kai.studentId).toBe(kaiId);
    expect(res.body.logins).toHaveLength(1);
    expect(res.body.logins[0].children).toEqual([{ studentId: kaiId, name: 'Kai' }]);
    expect(noorId).not.toEqual(kaiId);
  });
});
