/**
 * End-of-term summaries: a closed grading period and newly posted semester / exam / final marks
 * are told once per child through the notify queue; the child's settings and the preview.
 */
import request from 'supertest';
import express, { type Express } from 'express';
import { MongoClient, ObjectId, type Db } from 'mongodb';
import { AuthService } from '@scholaracle/auth';
import { studentsRouter } from './students';
import { queueTermSummaries } from '../ingest/v1/termSummaries';
import { ingestV1Router } from '../ingest/v1/ingest';
import { authMiddleware } from '../../middleware/auth';
import { requireParent } from '../../middleware/requireRole';
import { createErrorHandler } from '../../middleware/errorHandler';

const PORTAL_KID = 'portal-kid-1';
const INSTITUTION = 'district.example.net';
const SOURCE = 'src-skyward';
const SENT_COLLECTION = 'slc_term_summary_sent';

describe('end-of-term summaries', () => {
  jest.setTimeout(60_000);
  const jwtSecret = 'test-jwt-secret-min-32-chars-for-terms!!';
  let client: MongoClient;
  let database: Db;
  let app: Express;
  let parentToken: string;
  let connectorToken: string;
  let parentUserId: string;
  let studentId: string;

  beforeAll(async () => {
    client = new MongoClient(process.env['MONGODB_URI'] ?? 'mongodb://localhost:27017');
    await client.connect();
    database = client.db('scholaracle_test_term_summaries');
    await database.dropDatabase();
    const authService = new AuthService(database, jwtSecret);

    app = express();
    app.use(express.json());
    app.use(
      '/api/students',
      authMiddleware(authService),
      requireParent,
      studentsRouter({ database, baseUrl: 'http://test.example', jwtSecret })
    );
    app.use(
      '/api/ingest/v1',
      ingestV1Router({ database, jwtSecret, connectorJwtSecret: `${jwtSecret}-connector` })
    );
    app.use(createErrorHandler());

    const reg = await authService.register('summary-parent@test.com', 'password123', 'Parent');
    if (!reg.success || !reg.token || !reg.user?.id) throw new Error('register failed');
    parentToken = reg.token;
    parentUserId = reg.user.id;
    const child = new ObjectId();
    studentId = child.toHexString();
    await database.collection('students').insertOne({
      _id: child,
      userId: new ObjectId(parentUserId),
      studentId: PORTAL_KID,
      name: 'Casey Example',
      dataSources: [],
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const start = await request(app).post('/api/ingest/v1/device/start').send({});
    await request(app)
      .post('/api/ingest/v1/device/approve')
      .set('Authorization', `Bearer ${parentToken}`)
      .send({ userCode: start.body.userCode as string });
    const poll = await request(app)
      .post('/api/ingest/v1/device/poll')
      .send({ deviceCode: start.body.deviceCode as string });
    connectorToken = poll.body.connectorToken as string;
    await request(app)
      .post('/api/ingest/v1/sources')
      .set('Authorization', `Bearer ${connectorToken}`)
      .send({ sourceId: SOURCE, provider: 'skyward', adapterId: 'skyward', displayName: 'Skyward' })
      .expect(200);
  });

  afterAll(async () => {
    await database.dropDatabase();
    await client.close();
  });

  const key = (externalId: string, extra: Record<string, unknown> = {}): unknown => ({
    provider: 'skyward',
    adapterId: 'skyward',
    externalId,
    studentExternalId: PORTAL_KID,
    institutionExternalId: INSTITUTION,
    ...extra,
  });

  async function sync(ops: readonly unknown[]): Promise<string> {
    const run = await request(app)
      .post('/api/ingest/v1/runs')
      .set('Authorization', `Bearer ${connectorToken}`)
      .send({ sourceId: SOURCE })
      .expect(200);
    const runId = run.body.runId as string;
    await request(app)
      .post(`/api/ingest/v1/runs/${runId}/envelope`)
      .set('Authorization', `Bearer ${connectorToken}`)
      .send({
        schemaVersion: 'slc.ingest.v1',
        run: {
          runId,
          startedAt: new Date().toISOString(),
          provider: 'skyward',
          adapterId: 'skyward',
          adapterVersion: '1.0.0',
          mode: 'delta',
          timezone: 'America/Chicago',
        },
        source: { sourceId: SOURCE, displayName: 'Skyward' },
        ops,
      })
      .expect(200);
    await request(app)
      .post(`/api/ingest/v1/runs/${runId}/complete`)
      .set('Authorization', `Bearer ${connectorToken}`)
      .send({})
      .expect(200);
    return runId;
  }

  const first = { termName: '1ST', termStart: '2026-08-10', termEnd: '2026-10-09' };
  const second = { termName: '2ND', termStart: '2026-10-13', termEnd: '2026-12-18' };
  const NOW = new Date('2026-12-20T15:00:00Z');

  const snap = (
    id: string,
    percentGrade: number,
    asOfDate: string,
    term: Record<string, string>,
    extra: Record<string, unknown> = {}
  ): unknown => ({
    op: 'upsert',
    entity: 'gradeSnapshot',
    key: key(`skyward-grade-${id}`, { courseExternalId: id }),
    observedAt: new Date().toISOString(),
    record: { courseExternalId: id, percentGrade, asOfDate, ...term, ...extra },
  });
  const courseOp = (id: string, title: string): unknown => ({
    op: 'upsert',
    entity: 'course',
    key: key(id),
    observedAt: new Date().toISOString(),
    record: { title },
  });
  const graded = (id: string, n: number): unknown => ({
    op: 'upsert',
    entity: 'assignment',
    key: key(`skyward-assign-${id}-${n}`, { courseExternalId: id }),
    observedAt: new Date().toISOString(),
    record: {
      title: `${id} work ${n}`,
      dueAt: `2026-11-0${n}T17:59:00Z`,
      status: 'graded',
      pointsEarned: 5,
      pointsPossible: 10,
    },
  });

  interface IJob {
    readonly type: string;
    readonly data: { alert: Record<string, any> };
  }
  const jobs: IJob[] = [];
  const queue = {
    add: (type: string, _name: string, data: unknown): Promise<string> => {
      jobs.push({ type, data: data as IJob['data'] });
      return Promise.resolve('job');
    },
  };
  const run = (): Promise<number> =>
    queueTermSummaries({
      database,
      userId: parentUserId,
      queue: queue as never,
      now: NOW,
      webOrigin: 'https://example.test',
    });

  it('tells a closed period once, movers first, with last period beside it', async () => {
    await sync([
      courseOp('bio', 'Biology'),
      courseOp('art', 'Art'),
      snap('bio', 77, '2026-10-09', first),
      snap('bio', 65, '2026-12-18', second),
      snap('art', 90, '2026-12-18', second),
      graded('bio', 1),
      graded('bio', 2),
      graded('bio', 3),
    ]);
    expect(await run()).toBe(1);
    expect(jobs).toHaveLength(1);
    const alert = jobs[0]!.data.alert;
    expect(alert['type']).toBe('term_summary');
    const data = alert['relatedData'];
    expect(data.kind).toBe('closed');
    expect(data.termName).toBe('2ND');
    expect(data.classes[0]).toMatchObject({
      course: 'Biology',
      percent: 65,
      change: -12,
      isMover: true,
    });
    // Art has no graded work in the period: its percent is not stood behind.
    expect(data.classes.find((c: { course: string }) => c.course === 'Art').isThin).toBe(true);
    expect(data.textList).toContain('Biology 65% (-12)');

    expect(await run()).toBe(0);
    expect(jobs).toHaveLength(1);
  });

  it('never tells a period that is still running; it tells the newest one that has closed', async () => {
    await sync([
      snap('bio', 70, '2027-01-12', {
        termName: '3RD',
        termStart: '2027-01-05',
        termEnd: '2027-03-12',
      }),
    ]);
    await database.collection(SENT_COLLECTION).deleteMany({ kind: 'closed' });
    jobs.length = 0;
    await run();
    const closed = jobs.map((j) => j.data.alert['relatedData']).filter((d) => d.kind === 'closed');
    expect(closed.map((d) => d.termName)).toEqual(['2ND']);
  });

  it('tells newly posted semester, exam and final marks once, in one message', async () => {
    await sync([
      snap('bio', 65, '2026-12-19', second, { periodGrades: { SM1: '72', EX1: '90' } }),
      snap('art', 90, '2026-12-19', second, { periodGrades: { SM1: '91' } }),
    ]);
    jobs.length = 0;
    expect(await run()).toBe(1);
    const data = jobs[0]!.data.alert['relatedData'];
    expect(data.kind).toBe('marks');
    expect(data.marks).toHaveLength(3);
    expect(await run()).toBe(0);
    // A mark that arrives later is told on its own.
    await sync([
      snap('bio', 65, '2026-12-21', second, { periodGrades: { SM1: '72', EX1: '90', FIN: '70' } }),
    ]);
    jobs.length = 0;
    expect(await run()).toBe(1);
    expect(jobs[0]!.data.alert['relatedData'].marks).toEqual([
      { course: 'Biology', label: 'FIN', value: '70' },
    ]);
  });

  it('is on by default, switches off per child, and the text style is validated', async () => {
    const get = await request(app)
      .get(`/api/students/${studentId}`)
      .set('Authorization', `Bearer ${parentToken}`)
      .expect(200);
    expect(get.body.termSummary).toEqual({ enabled: true, textStyle: 'movers' });

    await request(app)
      .put(`/api/students/${studentId}/term-summary`)
      .set('Authorization', `Bearer ${parentToken}`)
      .send({ textStyle: 'everything' })
      .expect(400);
    const put = await request(app)
      .put(`/api/students/${studentId}/term-summary`)
      .set('Authorization', `Bearer ${parentToken}`)
      .send({ textStyle: 'all' })
      .expect(200);
    expect(put.body.termSummary).toEqual({ enabled: true, textStyle: 'all' });

    // Off: nothing is due, even for a period never told.
    await database.collection(SENT_COLLECTION).deleteMany({});
    await request(app)
      .put(`/api/students/${studentId}/term-summary`)
      .set('Authorization', `Bearer ${parentToken}`)
      .send({ enabled: false })
      .expect(200);
    jobs.length = 0;
    expect(await run()).toBe(0);

    await request(app)
      .put(`/api/students/${studentId}/term-summary`)
      .set('Authorization', `Bearer ${parentToken}`)
      .send({ enabled: true })
      .expect(200);
  });

  it('previews the text and the email, sends nothing, and marks nothing told', async () => {
    await database.collection(SENT_COLLECTION).deleteMany({});
    jobs.length = 0;
    const res = await request(app)
      .get(`/api/students/${studentId}/term-summary/preview`)
      .set('Authorization', `Bearer ${parentToken}`)
      .expect(200);
    expect(res.body.sends).toBe(false);
    expect(res.body.messages.length).toBeGreaterThan(0);
    const closed = res.body.messages.find((m: { kind: string }) => m.kind === 'closed');
    expect(closed.text).toContain('STOP');
    expect(closed.text.length).toBeLessThanOrEqual(160);
    expect(closed.emailBody).toContain('Biology');
    expect(jobs).toHaveLength(0);
    expect(await database.collection(SENT_COLLECTION).countDocuments()).toBe(0);
  });
});
