import request from 'supertest';
import express, { type Express } from 'express';
import { MongoClient, ObjectId, type Db } from 'mongodb';
import { AuthService } from '@scholaracle/auth';
import { SlcBindingRepository } from '@scholaracle/database';
import { MongoQueue, type IJobOptions } from '@scholaracle/agents';
import { ingestV1Router } from './ingest';
import { IngestReactRunner } from './ingestReactRunner';
import { createErrorHandler } from '../../../middleware/errorHandler';

interface IQueuedJob {
  readonly type: string;
  readonly name: string;
  readonly data: Record<string, unknown>;
}

/**
 * Missing work is told once per child per sync, not once per assignment, and a source's
 * first sync records its backlog without messaging anyone.
 */
describe('Ingest v1: missing-work messages', () => {
  let app: Express;
  let database: Db;
  let mongoClient: MongoClient;
  let authService: AuthService;
  const jobs: IQueuedJob[] = [];
  // One due date for every sync: the portal reports the same date each time.
  const DUE_AT = new Date(Date.now() - 86_400_000).toISOString();

  /** The real queue, except that the jobs a react adds (notify) are recorded, not queued. */
  class RecordingQueue extends MongoQueue {
    public override add(
      type: string,
      name: string,
      data: Record<string, unknown>,
      _options?: IJobOptions
    ): Promise<string> {
      jobs.push({ type, name, data });
      return Promise.resolve(`job-${jobs.length}`);
    }
  }
  let queue: RecordingQueue;

  const notifyJobs = (): IQueuedJob[] => jobs.filter((j) => j.type === 'notify');
  const alertOf = (job: IQueuedJob): Record<string, unknown> =>
    job.data['alert'] as Record<string, unknown>;

  beforeAll(async () => {
    const mongodbUri = process.env['MONGODB_URI'] ?? 'mongodb://localhost:27017';
    mongoClient = new MongoClient(mongodbUri);
    await mongoClient.connect();
    database = mongoClient.db('scholaracle_test_ingest_missing_alerts');
    authService = new AuthService(database, 'test-secret');
    queue = new RecordingQueue(database);

    app = express();
    app.use(express.json());
    app.use(
      '/api/ingest/v1',
      ingestV1Router({
        database,
        jwtSecret: 'test-secret',
        connectorJwtSecret: 'test-secret-connector',
        queue,
        // Each `sync` here is a separate sync: the account reacts right after it.
        reactTiming: { quietMs: 0, maxWaitMs: 0 },
      })
    );
    app.use(createErrorHandler());
  });

  afterAll(async () => {
    await database.dropDatabase();
    await mongoClient.close();
  });

  beforeEach(async () => {
    jobs.length = 0;
    for (const name of [
      'users',
      'students',
      'subscriptions',
      'slc_sources',
      'slc_runs',
      'slc_bindings',
      'slc_device_auth',
      'slc_devices',
      'revoked_connector_tokens',
      'slc_assignments',
      'alerts',
      'missing_escalation_events',
      'jobs',
    ]) {
      await database.collection(name).deleteMany({});
    }
  });

  async function connect(email: string): Promise<{ userId: string; connectorToken: string }> {
    const reg = await authService.register(email, 'password123', 'Parent');
    if (!reg.success || !reg.token || !reg.user?.id) throw new Error('register failed');
    const start = await request(app).post('/api/ingest/v1/device/start').send({});
    await request(app)
      .post('/api/ingest/v1/device/approve')
      .set('Authorization', `Bearer ${reg.token}`)
      .send({ userCode: start.body.userCode as string });
    const poll = await request(app)
      .post('/api/ingest/v1/device/poll')
      .send({ deviceCode: start.body.deviceCode as string });
    return { userId: reg.user.id, connectorToken: poll.body.connectorToken as string };
  }

  async function addChild(userId: string, name: string, sourceId: string): Promise<string> {
    const childId = new ObjectId();
    const hex = childId.toHexString();
    await database.collection('students').insertOne({
      _id: childId,
      userId: new ObjectId(userId),
      name,
      dataSources: [],
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    await new SlcBindingRepository(database).upsert({
      userId,
      portalAccountId: 'pa-test',
      studentId: hex,
      sourceId,
      studentExternalId: hex,
    });
    return hex;
  }

  /** One sync of `missing` (assignment ids) for `studentExternalId` from `sourceId`. */
  async function sync(
    connectorToken: string,
    sourceId: string,
    studentExternalId: string,
    missing: readonly string[],
    tellStudent?: (studentId: string) => Promise<unknown>
  ): Promise<void> {
    await request(app)
      .post('/api/ingest/v1/sources')
      .set('Authorization', `Bearer ${connectorToken}`)
      .send({ sourceId, provider: 'aeries', adapterId: 'aeries', displayName: 'Aeries' })
      .expect(200);
    const run = await request(app)
      .post('/api/ingest/v1/runs')
      .set('Authorization', `Bearer ${connectorToken}`)
      .send({ sourceId })
      .expect(200);
    const runId = run.body.runId as string;
    const now = new Date();
    await request(app)
      .post(`/api/ingest/v1/runs/${runId}/envelope`)
      .set('Authorization', `Bearer ${connectorToken}`)
      .send({
        schemaVersion: 'slc.ingest.v1',
        run: {
          runId,
          startedAt: now.toISOString(),
          provider: 'aeries',
          adapterId: 'aeries',
          adapterVersion: '1.0.0',
          mode: 'delta',
          timezone: 'America/Chicago',
        },
        source: { sourceId, displayName: 'Aeries' },
        ops: missing.map((externalId) => ({
          op: 'upsert' as const,
          entity: 'assignment' as const,
          key: {
            provider: 'aeries',
            adapterId: 'aeries',
            externalId,
            studentExternalId,
            institutionExternalId: 'district.example.net',
            courseExternalId: 'course-1',
          },
          observedAt: now.toISOString(),
          record: { title: `Worksheet ${externalId}`, dueAt: DUE_AT, status: 'missing' },
        })),
      })
      .expect(200);
    const notifiedBefore = notifyJobs().length;
    await request(app)
      .post(`/api/ingest/v1/runs/${runId}/complete`)
      .set('Authorization', `Bearer ${connectorToken}`)
      .send({ coverage: { students: [{ studentExternalId, courses: 1 }] } })
      .expect(200);
    // The account reacts in the after-sync job, not in the response.
    await new Promise((resolve) => setImmediate(resolve));
    expect(notifyJobs()).toHaveLength(notifiedBefore);
    await new IngestReactRunner({ database, queue, tellStudent }).drain();
    // Notify jobs are queued without awaiting the react.
    await new Promise((resolve) => setImmediate(resolve));
  }

  it("records a source's first-sync backlog without messaging anyone", async () => {
    const { userId, connectorToken } = await connect('first-sync@test.com');
    const child = await addChild(userId, 'Casey Example', 'src-aeries');

    await sync(connectorToken, 'src-aeries', child, ['a1', 'a2', 'a3']);

    const alerts = await database.collection('alerts').find({ userId }).toArray();
    expect(alerts).toHaveLength(3);
    expect(alerts.every((a) => a['relatedData']?.['baseline'] === true)).toBe(true);
    expect(notifyJobs()).toHaveLength(0);
  });

  it('sends one message per child for a later sync, listing every new item', async () => {
    const { userId, connectorToken } = await connect('later-sync@test.com');
    const child = await addChild(userId, 'Casey Example', 'src-aeries');
    await sync(connectorToken, 'src-aeries', child, ['a1']);
    jobs.length = 0;

    await sync(connectorToken, 'src-aeries', child, ['a1', 'a2', 'a3', 'a4']);

    const notify = notifyJobs();
    expect(notify).toHaveLength(1);
    const alert = alertOf(notify[0]!);
    expect(alert).toMatchObject({ studentId: child, type: 'missing_assignment' });
    const relatedData = alert['relatedData'] as Record<string, unknown>;
    expect(relatedData['missingCount']).toBe(3);
    expect(relatedData['studentName']).toBe('Casey Example');
    // Every item still has its own alert row (the in-app list and de-duplication).
    expect(await database.collection('alerts').countDocuments({ userId })).toBe(4);
  });

  it('keeps a single new missing assignment as its own plain message', async () => {
    const { userId, connectorToken } = await connect('single@test.com');
    const child = await addChild(userId, 'Casey Example', 'src-aeries');
    await sync(connectorToken, 'src-aeries', child, ['a1']);
    jobs.length = 0;

    await sync(connectorToken, 'src-aeries', child, ['a1', 'a2']);

    const notify = notifyJobs();
    expect(notify).toHaveLength(1);
    const relatedData = alertOf(notify[0]!)['relatedData'] as Record<string, unknown>;
    expect(relatedData['missingCount']).toBeUndefined();
    expect(relatedData['title']).toBe('Worksheet a2');
  });

  it('sends nothing when a later sync finds nothing new', async () => {
    const { userId, connectorToken } = await connect('unchanged@test.com');
    const child = await addChild(userId, 'Casey Example', 'src-aeries');
    await sync(connectorToken, 'src-aeries', child, ['a1', 'a2']);
    jobs.length = 0;

    await sync(connectorToken, 'src-aeries', child, ['a1', 'a2']);

    expect(notifyJobs()).toHaveLength(0);
  });

  it('writes separate messages for two children found in the same sync', async () => {
    const { userId, connectorToken } = await connect('siblings@test.com');
    const older = await addChild(userId, 'Casey Example', 'src-aeries');
    const younger = await addChild(userId, 'Jordan Example', 'src-aeries-2');
    await sync(connectorToken, 'src-aeries', older, ['o0']);
    await sync(connectorToken, 'src-aeries-2', younger, ['y0']);
    jobs.length = 0;

    await sync(connectorToken, 'src-aeries', older, ['o0', 'o1', 'o2']);
    await sync(connectorToken, 'src-aeries-2', younger, ['y0', 'y1', 'y2']);

    const byChild = new Map(notifyJobs().map((j) => [alertOf(j)['studentId'], j]));
    expect(byChild.size).toBe(2);
    expect(notifyJobs()).toHaveLength(2);
    for (const child of [older, younger]) {
      const relatedData = alertOf(byChild.get(child)!)['relatedData'] as Record<string, unknown>;
      expect(relatedData['missingCount']).toBe(2);
    }
  });

  describe('the escalation rule: many new items for one child in one react', () => {
    const events = (): Promise<Record<string, unknown>[]> =>
      database.collection('missing_escalation_events').find({}).toArray();

    it('records an event for the workers at 3 new items, with the exact count', async () => {
      const { userId, connectorToken } = await connect('escalate-3@test.com');
      const child = await addChild(userId, 'Casey Example', 'src-aeries');
      await sync(connectorToken, 'src-aeries', child, ['a1']);

      await sync(connectorToken, 'src-aeries', child, ['a1', 'a2', 'a3', 'a4']);

      const rows = await events();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ studentId: child, newCount: 3 });
      expect((rows[0]?.['items'] as unknown[]).length).toBe(3);
    });

    it('records nothing at 2 new items', async () => {
      const { userId, connectorToken } = await connect('escalate-2@test.com');
      const child = await addChild(userId, 'Casey Example', 'src-aeries');
      await sync(connectorToken, 'src-aeries', child, ['a1']);

      await sync(connectorToken, 'src-aeries', child, ['a1', 'a2', 'a3']);

      expect(await events()).toHaveLength(0);
    });

    it("records nothing for a source's first-sync backlog, however large", async () => {
      const { userId, connectorToken } = await connect('escalate-backlog@test.com');
      const child = await addChild(userId, 'Casey Example', 'src-aeries');

      await sync(connectorToken, 'src-aeries', child, ['a1', 'a2', 'a3', 'a4', 'a5']);

      expect(await events()).toHaveLength(0);
    });

    it('tells the student login once per child per react, for children with new work only', async () => {
      const { userId, connectorToken } = await connect('student-first@test.com');
      const child = await addChild(userId, 'Casey Example', 'src-aeries');
      await sync(connectorToken, 'src-aeries', child, ['a1']);
      const told: string[] = [];

      // The react itself, with the heads-up replaced: no real message is made.
      await sync(connectorToken, 'src-aeries', child, ['a1', 'a2'], (id) => {
        told.push(id);
        return Promise.resolve();
      });
      await sync(connectorToken, 'src-aeries', child, ['a1', 'a2'], (id) => {
        told.push(id);
        return Promise.resolve();
      });

      expect(told).toEqual([child]);
    });
  });
});
