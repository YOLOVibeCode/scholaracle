import request from 'supertest';
import express, { type Express } from 'express';
import { MongoClient, ObjectId, type Db } from 'mongodb';
import { AuthService } from '@scholaracle/auth';
import { SlcBindingRepository } from '@scholaracle/database';
import { MongoQueue, type IJobOptions } from '@scholaracle/agents';
import { ingestV1Router } from './ingest';
import { IngestReactRunner } from './ingestReactRunner';
import { createErrorHandler } from '../../../middleware/errorHandler';

const MIN = 60_000;
const QUIET = 5 * MIN;
const CAP = 30 * MIN;
const INSTITUTION = 'district.example.net';

interface IRecordedJob {
  readonly type: string;
  readonly data: Record<string, unknown>;
}

/**
 * The account reacts once, after the sources a sync touches have all landed and been joined:
 * each run's `/complete` only pushes the account's one react job back.
 */
describe('Ingest v1: the account reacts after the joined view', () => {
  let database: Db;
  let mongoClient: MongoClient;
  let authService: AuthService;
  let app: Express;
  let now: Date;
  const recorded: IRecordedJob[] = [];

  /** The real queue, except that what a react queues (notify jobs) is recorded. */
  class RecordingQueue extends MongoQueue {
    public override add(
      type: string,
      _name: string,
      data: Record<string, unknown>,
      _options?: IJobOptions
    ): Promise<string> {
      recorded.push({ type, data });
      return Promise.resolve(`job-${recorded.length}`);
    }
  }
  let queue: RecordingQueue;

  const clock = (): Date => now;
  const advance = (ms: number): void => {
    now = new Date(now.getTime() + ms);
  };
  const notifyJobs = (): IRecordedJob[] => recorded.filter((j) => j.type === 'notify');
  const runner = (q: MongoQueue = queue): IngestReactRunner =>
    new IngestReactRunner({ database, queue: q, clock });
  const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

  beforeAll(async () => {
    mongoClient = new MongoClient(process.env['MONGODB_URI'] ?? 'mongodb://localhost:27017');
    await mongoClient.connect();
    database = mongoClient.db('scholaracle_test_ingest_react_after_join');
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
        reactTiming: { quietMs: QUIET, maxWaitMs: CAP },
        clock,
      })
    );
    app.use(createErrorHandler());
  });

  afterAll(async () => {
    await database.dropDatabase();
    await mongoClient.close();
  });

  beforeEach(async () => {
    recorded.length = 0;
    now = new Date();
    for (const name of await database.listCollections({}, { nameOnly: true }).toArray()) {
      await database.collection(name.name).deleteMany({});
    }
  });

  async function connect(email: string): Promise<{ userId: string; token: string }> {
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
    return { userId: reg.user.id, token: poll.body.connectorToken as string };
  }

  async function addChild(userId: string, sourceIds: readonly string[]): Promise<string> {
    const childId = new ObjectId();
    const hex = childId.toHexString();
    await database.collection('students').insertOne({
      _id: childId,
      userId: new ObjectId(userId),
      name: 'Casey Example',
      dataSources: [],
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    for (const sourceId of sourceIds) {
      await new SlcBindingRepository(database).upsert({
        userId,
        portalAccountId: `pa-${sourceId}`,
        studentId: hex,
        sourceId,
        studentExternalId: hex,
      });
    }
    return hex;
  }

  const yesterday = new Date(Date.now() - 86_400_000).toISOString();

  function courseOp(provider: string, child: string, externalId: string, title: string): unknown {
    return {
      op: 'upsert',
      entity: 'course',
      key: {
        provider,
        adapterId: provider,
        externalId,
        studentExternalId: child,
        institutionExternalId: INSTITUTION,
      },
      observedAt: new Date().toISOString(),
      record: { title },
    };
  }

  function assignmentOp(
    provider: string,
    child: string,
    courseExternalId: string,
    externalId: string,
    title: string,
    status: string
  ): unknown {
    return {
      op: 'upsert',
      entity: 'assignment',
      key: {
        provider,
        adapterId: provider,
        externalId,
        studentExternalId: child,
        institutionExternalId: INSTITUTION,
        courseExternalId,
      },
      observedAt: new Date().toISOString(),
      record: { title, dueAt: yesterday, status },
    };
  }

  /** One run of `sourceId` uploading `ops`, committed at the clock's time. */
  async function sync(
    token: string,
    sourceId: string,
    provider: string,
    child: string,
    ops: readonly unknown[]
  ): Promise<void> {
    await request(app)
      .post('/api/ingest/v1/sources')
      .set('Authorization', `Bearer ${token}`)
      .send({ sourceId, provider, adapterId: provider, displayName: provider })
      .expect(200);
    const run = await request(app)
      .post('/api/ingest/v1/runs')
      .set('Authorization', `Bearer ${token}`)
      .send({ sourceId })
      .expect(200);
    const runId = run.body.runId as string;
    await request(app)
      .post(`/api/ingest/v1/runs/${runId}/envelope`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        schemaVersion: 'slc.ingest.v1',
        run: {
          runId,
          startedAt: new Date().toISOString(),
          provider,
          adapterId: provider,
          adapterVersion: '1.0.0',
          mode: 'delta',
          timezone: 'America/Chicago',
        },
        source: { sourceId, displayName: provider },
        ops,
      })
      .expect(200);
    const complete = await request(app)
      .post(`/api/ingest/v1/runs/${runId}/complete`)
      .set('Authorization', `Bearer ${token}`)
      .send({ coverage: { students: [{ studentExternalId: child, courses: 1 }] } })
      .expect(200);
    expect(complete.body).toMatchObject({ committed: true, derivedAlertsQueued: true });
    await settle();
  }

  /** Both sources have synced once (their first-sync backlog is never messaged). */
  async function family(): Promise<{ userId: string; token: string; child: string }> {
    const { userId, token } = await connect(`parent-${new ObjectId().toHexString()}@test.com`);
    const child = await addChild(userId, ['src-canvas', 'src-skyward']);
    await sync(token, 'src-canvas', 'canvas', child, []);
    await sync(token, 'src-skyward', 'skyward', child, []);
    advance(CAP);
    await runner().drain();
    recorded.length = 0;
    return { userId, token, child };
  }

  async function missingAlertTitles(userId: string): Promise<string[]> {
    const rows = await database
      .collection('alerts')
      .find({ userId, type: 'missing_assignment' })
      .toArray();
    return rows.map((row) => String(row['relatedData']?.['title'])).sort();
  }

  it('two sources landing within the quiet window: one react, after the window', async () => {
    const { userId, token, child } = await family();

    await sync(token, 'src-canvas', 'canvas', child, [
      courseOp('canvas', child, 'canvas-art', 'Pottery'),
      assignmentOp('canvas', child, 'canvas-art', 'c-1', 'Worksheet 1', 'missing'),
    ]);
    advance(2 * MIN);
    await sync(token, 'src-skyward', 'skyward', child, [
      courseOp('skyward', child, 'sky-math', 'ALGEBRA'),
      assignmentOp('skyward', child, 'sky-math', 's-1', 'Quiz 3', 'missing'),
    ]);

    // Nothing has reacted yet: no alert rows, no messages, while the window runs.
    advance(4 * MIN);
    expect(await runner().drain()).toBe(0);
    expect(await missingAlertTitles(userId)).toEqual([]);
    expect(notifyJobs()).toHaveLength(0);

    // Five minutes after the last run landed, the account reacts once, to both sources.
    advance(1 * MIN);
    expect(await runner().drain()).toBe(1);
    await settle();
    expect(await missingAlertTitles(userId)).toEqual(['Quiz 3', 'Worksheet 1']);
    const notify = notifyJobs();
    expect(notify).toHaveLength(1);
    const alert = notify[0]?.data['alert'] as Record<string, unknown>;
    expect(alert['studentId']).toBe(child);
    expect((alert['relatedData'] as Record<string, unknown>)['missingCount']).toBe(2);

    expect(await runner().drain()).toBe(0);
  });

  it('runs that keep landing cannot put it off past the cap; a run after that reacts too', async () => {
    const { token, child } = await family();
    const start = now.getTime();

    for (let i = 0; i < 8; i += 1) {
      await sync(token, 'src-canvas', 'canvas', child, [
        assignmentOp('canvas', child, 'canvas-art', `c-${i}`, `Worksheet ${i}`, 'missing'),
      ]);
      advance(4 * MIN);
    }
    // Runs at 0, 4, ..., 28 minutes; the last one would put it at 33, the cap says 30.
    now = new Date(start + CAP - 1);
    expect(await runner().drain()).toBe(0);
    now = new Date(start + CAP);
    expect(await runner().drain()).toBe(1);

    // A run after the react starts a new batch, and gets its own react.
    now = new Date(start + 33 * MIN);
    await sync(token, 'src-canvas', 'canvas', child, [
      assignmentOp('canvas', child, 'canvas-art', 'c-late', 'Worksheet late', 'missing'),
    ]);
    now = new Date(start + 37 * MIN);
    expect(await runner().drain()).toBe(0);
    now = new Date(start + 38 * MIN);
    expect(await runner().drain()).toBe(1);
    await settle();
    const lastNotify = notifyJobs().at(-1)?.data['alert'] as Record<string, unknown>;
    expect((lastNotify['relatedData'] as Record<string, unknown>)['title']).toBe('Worksheet late');
  });

  it('alerts on the joined data: Canvas work the Skyward gradebook has graded is not alerted', async () => {
    const { userId, token, child } = await family();

    // Canvas lands first and says missing; Skyward lands a minute later with it graded.
    await sync(token, 'src-canvas', 'canvas', child, [
      courseOp('canvas', child, 'canvas-art', 'Pottery'),
      assignmentOp('canvas', child, 'canvas-art', 'c-glaze', 'Glaze Test Tiles', 'missing'),
      assignmentOp('canvas', child, 'canvas-art', 'c-sketch', 'Sketchbook 5', 'missing'),
    ]);
    advance(MIN);
    await sync(token, 'src-skyward', 'skyward', child, [
      courseOp('skyward', child, 'sky-art', 'POTTERY'),
      assignmentOp('skyward', child, 'sky-art', 's-glaze', 'Glaze Test Tiles', 'graded'),
    ]);
    advance(QUIET);
    expect(await runner().drain()).toBe(1);
    await settle();

    // Reacting on the Canvas run alone would have alerted (and texted) Glaze Test Tiles.
    expect(await missingAlertTitles(userId)).toEqual(['Sketchbook 5']);
    const notify = notifyJobs();
    expect(notify).toHaveLength(1);
    const alert = notify[0]?.data['alert'] as Record<string, unknown>;
    expect((alert['relatedData'] as Record<string, unknown>)['title']).toBe('Sketchbook 5');
  });

  it('two drainers (two API instances) react once', async () => {
    const { userId, token, child } = await family();
    await sync(token, 'src-canvas', 'canvas', child, [
      assignmentOp('canvas', child, 'canvas-art', 'c-1', 'Worksheet 1', 'missing'),
    ]);
    advance(QUIET);

    const other = new RecordingQueue(database);
    const counts = await Promise.all([runner().drain(), runner(other).drain()]);
    await settle();

    expect(counts[0]! + counts[1]!).toBe(1);
    expect(notifyJobs()).toHaveLength(1);
    expect(await missingAlertTitles(userId)).toEqual(['Worksheet 1']);
  });

  it('a react cut short by a restart is taken back and reacts once', async () => {
    const { userId, token, child } = await family();
    await sync(token, 'src-canvas', 'canvas', child, [
      assignmentOp('canvas', child, 'canvas-art', 'c-1', 'Worksheet 1', 'missing'),
    ]);
    advance(QUIET);

    // An instance claims the react and dies before it does anything.
    const dead = new RecordingQueue(database);
    expect(await dead.getNextJob({ type: 'ingest_react', now })).not.toBeNull();
    const survivor = runner(new RecordingQueue(database));
    expect(await survivor.drain()).toBe(0);

    // Once its lock is stale the survivor takes it back and the account reacts, once.
    advance(6 * MIN);
    expect(await survivor.sweepStalled()).toBe(1);
    expect(await survivor.drain()).toBe(1);
    await settle();
    expect(notifyJobs()).toHaveLength(1);
    expect(await missingAlertTitles(userId)).toEqual(['Worksheet 1']);
    expect(
      await dead.completeDebounced(
        (await dead.findDebounced(`ingest_react:${userId}`))!._id.toString()
      )
    ).toBe(false);
  });

  it('a first sync landing with a regular one: only the first-sync backlog is not messaged', async () => {
    const { userId, token } = await connect('first-and-later@test.com');
    const child = await addChild(userId, ['src-canvas', 'src-skyward']);
    // Skyward has synced before; Canvas is new to the family.
    await sync(token, 'src-skyward', 'skyward', child, []);
    advance(CAP);
    await runner().drain();
    recorded.length = 0;

    await sync(token, 'src-canvas', 'canvas', child, [
      assignmentOp('canvas', child, 'canvas-art', 'c-old', 'Old backlog', 'missing'),
    ]);
    advance(MIN);
    await sync(token, 'src-skyward', 'skyward', child, [
      assignmentOp('skyward', child, 'sky-math', 's-new', 'Quiz 4', 'missing'),
    ]);
    advance(QUIET);
    expect(await runner().drain()).toBe(1);
    await settle();

    expect(await missingAlertTitles(userId)).toEqual(['Old backlog', 'Quiz 4']);
    const notify = notifyJobs();
    expect(notify).toHaveLength(1);
    const alert = notify[0]?.data['alert'] as Record<string, unknown>;
    expect((alert['relatedData'] as Record<string, unknown>)['title']).toBe('Quiz 4');
  });

  it('returns quickly with the reaction queued, and reports a budget hit from the last react', async () => {
    const { userId, token, child } = await family();
    await database
      .collection('jobs')
      .updateOne({ dedupeKey: `ingest_react:${userId}` }, { $set: { 'data.aiBudgetHitAt': now } });

    const run = await request(app)
      .post('/api/ingest/v1/runs')
      .set('Authorization', `Bearer ${token}`)
      .send({ sourceId: 'src-canvas' })
      .expect(200);
    const runId = run.body.runId as string;
    await request(app)
      .post(`/api/ingest/v1/runs/${runId}/envelope`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        schemaVersion: 'slc.ingest.v1',
        run: {
          runId,
          startedAt: new Date().toISOString(),
          provider: 'canvas',
          adapterId: 'canvas',
          adapterVersion: '1.0.0',
          mode: 'delta',
          timezone: 'America/Chicago',
        },
        source: { sourceId: 'src-canvas', displayName: 'canvas' },
        ops: [assignmentOp('canvas', child, 'canvas-art', 'c-1', 'Worksheet 1', 'missing')],
      })
      .expect(200);
    const complete = await request(app)
      .post(`/api/ingest/v1/runs/${runId}/complete`)
      .set('Authorization', `Bearer ${token}`)
      .send({})
      .expect(200);

    expect(complete.body).toEqual({
      success: true,
      committed: true,
      newCursor: null,
      derivedAlertsQueued: true,
      codes: ['AI_BUDGET'],
    });
    expect(await missingAlertTitles(userId)).toEqual([]);
  });
});
