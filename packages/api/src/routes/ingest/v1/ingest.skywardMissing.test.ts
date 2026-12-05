/**
 * Skyward lists one piece of missing work twice (its "Missing Assignments" list and an "M" in
 * the gradebook) and never clears the list. A sync must raise one missing-work alert per piece
 * of work, and none for work the latest sync no longer lists.
 */

import request from 'supertest';
import express, { type Express } from 'express';
import { MongoClient, type Db } from 'mongodb';
import { AuthService } from '@scholaracle/auth';
import { AlertType } from '@scholaracle/contracts';
import { ingestV1Router } from './ingest';
import { createErrorHandler } from '../../../middleware/errorHandler';
import { seedBindingsForEnvelope } from '../../../test-utils/seedIngestBinding';

const EMAIL = 'skyward-missing-alerts@test.com';
const SOURCE_ID = 'src-skyward-missing';
const KEY = {
  provider: 'skyward',
  adapterId: 'skyward',
  studentExternalId: 'stu-casey',
  institutionExternalId: 'inst-example-hs',
  courseExternalId: 'skyward-course-ALG',
};

describe('Ingest v1: Skyward missing-work alerts', () => {
  let app: Express;
  let database: Db;
  let mongoClient: MongoClient;
  let userToken: string;
  let ownerUserId: string;

  beforeAll(async () => {
    mongoClient = new MongoClient(process.env['MONGODB_URI'] ?? 'mongodb://localhost:27017');
    await mongoClient.connect();
    database = mongoClient.db(process.env['MONGODB_DB_NAME'] ?? 'scholaracle_test');

    await database.collection('users').deleteMany({ email: EMAIL });
    process.env['CONNECTOR_JWT_SECRET'] = 'test-secret-connector';
    const authService = new AuthService(database, 'test-secret');
    const reg = await authService.register(EMAIL, 'password123', 'Casey Parent');
    if (!reg.success || !reg.token || !reg.user?.id) throw new Error('register failed');
    userToken = reg.token;
    ownerUserId = reg.user.id;
    const now = new Date();
    await database.collection('subscriptions').insertOne({
      userId: ownerUserId,
      plan: 'family',
      status: 'active',
      currentPeriodStart: now,
      currentPeriodEnd: new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000),
      billingCycle: 'monthly',
      createdAt: now,
      updatedAt: now,
      events: [{ type: 'created', toPlan: 'family', timestamp: now }],
    });

    app = express();
    app.use(express.json());
    app.use(
      '/api/ingest/v1',
      ingestV1Router({
        database,
        jwtSecret: 'test-secret',
        connectorJwtSecret: 'test-secret-connector',
      })
    );
    app.use(createErrorHandler());
  });

  afterAll(async () => {
    await database.collection('slc_assignments').deleteMany({ userId: ownerUserId });
    await database.collection('alerts').deleteMany({ userId: ownerUserId });
    await mongoClient.close();
  });

  async function connectorToken(): Promise<string> {
    const start = await request(app).post('/api/ingest/v1/device/start').send({});
    await request(app)
      .post('/api/ingest/v1/device/approve')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ userCode: start.body.userCode as string });
    const poll = await request(app)
      .post('/api/ingest/v1/device/poll')
      .send({ deviceCode: start.body.deviceCode as string });
    return poll.body.connectorToken as string;
  }

  it('alerts once for work on both the list and the gradebook, never for work no longer listed', async () => {
    // Today (UTC), date-only like the transformer writes: past due, inside any semester.
    const due = new Date().toISOString().slice(0, 10);
    const syncedAt = new Date();
    // Last week's sync listed the lab report as missing; this sync does not list it.
    await database.collection('slc_assignments').insertOne({
      userId: ownerUserId,
      ...KEY,
      externalId: `skyward-missing-lab-report-3-${due}`,
      termExternalId: null,
      observedAt: new Date(syncedAt.getTime() - 7 * 24 * 60 * 60 * 1000),
      updatedAt: new Date(),
      deletedAt: null,
      record: { title: 'Lab Report', status: 'missing', dueAt: due },
    });

    const token = await connectorToken();
    await request(app).post('/api/ingest/v1/sources').set('Authorization', `Bearer ${token}`).send({
      sourceId: SOURCE_ID,
      provider: 'skyward',
      adapterId: 'skyward',
      displayName: 'Skyward',
      portalBaseUrl: 'https://skyward.example.edu',
    });
    const run = await request(app)
      .post('/api/ingest/v1/runs')
      .set('Authorization', `Bearer ${token}`)
      .send({ sourceId: SOURCE_ID });
    expect(run.status).toBe(200);
    const runId = run.body.runId as string;

    const observedAt = syncedAt.toISOString();
    const assignment = (externalId: string, record: Record<string, unknown>) => ({
      op: 'upsert',
      entity: 'assignment',
      key: { ...KEY, externalId },
      observedAt,
      record: { courseExternalId: KEY.courseExternalId, ...record },
    });
    const envelope = {
      schemaVersion: 'slc.ingest.v1',
      run: {
        runId,
        startedAt: observedAt,
        provider: 'skyward',
        adapterId: 'skyward',
        adapterVersion: '1.0.0',
        mode: 'delta',
        timezone: 'America/Chicago',
      },
      source: {
        sourceId: SOURCE_ID,
        displayName: 'Skyward',
        portalBaseUrl: 'https://skyward.example.edu',
      },
      ops: [
        assignment(`skyward-missing-unit-quiz-3-${due}`, {
          title: 'Unit Quiz',
          status: 'missing',
          dueAt: due,
        }),
        assignment(`skyward-assign-3-unit-quiz-${due}`, {
          title: 'Unit Quiz',
          status: 'missing',
          dueAt: due,
          pointsPossible: 20,
        }),
        assignment(`skyward-assign-3-lab-report-${due}`, {
          title: 'Lab Report',
          status: 'graded',
          dueAt: due,
          pointsPossible: 10,
          pointsEarned: 9,
        }),
        assignment(`skyward-missing-worksheet-3-${due}`, {
          title: 'Worksheet',
          status: 'missing',
          dueAt: due,
        }),
      ],
    };
    await seedBindingsForEnvelope(database, ownerUserId, envelope);
    const upload = await request(app)
      .post(`/api/ingest/v1/runs/${runId}/envelope`)
      .set('Authorization', `Bearer ${token}`)
      .send(envelope);
    expect(upload.status).toBe(200);
    const complete = await request(app)
      .post(`/api/ingest/v1/runs/${runId}/complete`)
      .set('Authorization', `Bearer ${token}`)
      .send({});
    expect(complete.status).toBe(200);

    const alerts = await database
      .collection('alerts')
      .find({ userId: ownerUserId, type: AlertType.MISSING_ASSIGNMENT })
      .toArray();
    const alerted = alerts
      .map((a) => (a['relatedData'] as Record<string, unknown>)['externalId'] as string)
      .sort();
    expect(alerted).toEqual([
      `skyward-assign-3-unit-quiz-${due}`,
      `skyward-missing-worksheet-3-${due}`,
    ]);
  });
});
