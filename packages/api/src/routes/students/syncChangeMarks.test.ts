/**
 * "Changed in the latest sync": ingest records what a sync changed on each row, and the
 * action board and grades say which items the latest sync of their source changed, until the
 * next sync of that source. Importance order is untouched.
 */
import request from 'supertest';
import express, { type Express } from 'express';
import { MongoClient, ObjectId, type Db } from 'mongodb';
import { AuthService } from '@scholaracle/auth';
import type { IActionBoardResponse, IStudentGradesResponse } from '@scholaracle/contracts';
import { studentsRouter } from './students';
import { ingestV1Router } from '../ingest/v1/ingest';
import { authMiddleware } from '../../middleware/auth';
import { requireParent } from '../../middleware/requireRole';
import { createErrorHandler } from '../../middleware/errorHandler';

const PORTAL_KID = 'portal-kid-1';
const INSTITUTION = 'district.example.net';
const SOURCE = 'src-aeries';

describe('changed-since-last-sync marks', () => {
  jest.setTimeout(60_000);
  const jwtSecret = 'test-jwt-secret-min-32-chars-for-marks!!';
  let client: MongoClient;
  let database: Db;
  let app: Express;
  let parentToken: string;
  let connectorToken: string;
  let parentUserId: string;
  let studentId: string;

  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  const nextWeek = new Date(Date.now() + 6 * 86_400_000).toISOString().slice(0, 10);

  beforeAll(async () => {
    client = new MongoClient(process.env['MONGODB_URI'] ?? 'mongodb://localhost:27017');
    await client.connect();
    database = client.db('scholaracle_test_sync_change_marks');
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

    const reg = await authService.register('marks-parent@test.com', 'password123', 'Parent');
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
      .send({ sourceId: SOURCE, provider: 'aeries', adapterId: 'aeries', displayName: 'Aeries' })
      .expect(200);
  });

  afterAll(async () => {
    await database.dropDatabase();
    await client.close();
  });

  const key = (externalId: string, extra: Record<string, unknown> = {}): unknown => ({
    provider: 'aeries',
    adapterId: 'aeries',
    externalId,
    studentExternalId: PORTAL_KID,
    institutionExternalId: INSTITUTION,
    ...extra,
  });

  function assignment(externalId: string, title: string, status: string, dueAt: string): unknown {
    return {
      op: 'upsert',
      entity: 'assignment',
      key: key(externalId, { courseExternalId: 'math' }),
      observedAt: new Date().toISOString(),
      record: { title, status, dueAt },
    };
  }

  function courseGrade(percentGrade: number): unknown {
    return {
      op: 'upsert',
      entity: 'gradeSnapshot',
      key: key('aeries-grade-math', { courseExternalId: 'math' }),
      observedAt: new Date().toISOString(),
      record: { courseExternalId: 'math', percentGrade, asOfDate: tomorrow },
    };
  }

  const course = {
    op: 'upsert',
    entity: 'course',
    key: key('math'),
    observedAt: new Date().toISOString(),
    record: { title: 'Algebra' },
  };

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
          provider: 'aeries',
          adapterId: 'aeries',
          adapterVersion: '1.0.0',
          mode: 'delta',
          timezone: 'America/Chicago',
        },
        source: { sourceId: SOURCE, displayName: 'Aeries' },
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

  async function board(): Promise<IActionBoardResponse> {
    const res = await request(app)
      .get(`/api/students/${studentId}/action-board`)
      .set('Authorization', `Bearer ${parentToken}`)
      .expect(200);
    return res.body as IActionBoardResponse;
  }

  async function grades(): Promise<IStudentGradesResponse> {
    const res = await request(app)
      .get(`/api/students/${studentId}/grades`)
      .set('Authorization', `Bearer ${parentToken}`)
      .expect(200);
    return res.body as IStudentGradesResponse;
  }

  const boardMarks = (b: IActionBoardResponse): Record<string, string | false> =>
    Object.fromEntries(
      b.buckets.flatMap((bucket) =>
        bucket.items.map((item) => [
          item.title,
          item.changedSinceLastSync === true ? (item.changeKind ?? 'unknown') : false,
        ])
      )
    );

  it("does not mark a source's first sync as all new", async () => {
    await sync([
      course,
      assignment('a1', 'Worksheet 1', 'assigned', tomorrow),
      assignment('a2', 'Worksheet 2', 'assigned', nextWeek),
      courseGrade(88),
    ]);

    const b = await board();
    expect(boardMarks(b)).toEqual({ 'Worksheet 1': false, 'Worksheet 2': false });
    expect(b.changesSinceLastSync).toBe(0);
    const g = await grades();
    expect(g.courseGrades[0]?.changedSinceLastSync).toBe(false);
    expect(g.changesSinceLastSync).toBe(0);
  });

  it('marks what the next sync changed: missing, new, and the course grade going up', async () => {
    const before = await board();
    const runId = await sync([
      course,
      assignment('a1', 'Worksheet 1', 'missing', tomorrow),
      assignment('a2', 'Worksheet 2', 'assigned', nextWeek),
      assignment('a3', 'Worksheet 3', 'assigned', nextWeek),
      courseGrade(91),
    ]);

    const b = await board();
    expect(boardMarks(b)).toEqual({
      'Worksheet 1': 'missing',
      'Worksheet 2': false,
      'Worksheet 3': 'new',
    });
    expect(b.changesSinceLastSync).toBe(3);
    const gradeMark = b.buckets.flatMap((bucket) => bucket.items)[0]?.course.gradeChange;
    expect(gradeMark).toEqual({
      changedSinceLastSync: true,
      changeKind: 'grade',
      changeDirection: 'up',
    });
    // The mark never reorders: the buckets and their order are what they were.
    expect(b.buckets.map((bucket) => bucket.id)).toEqual(before.buckets.map((bucket) => bucket.id));
    expect(b.buckets[0]?.id).toBe('needs_attention');
    expect(b.buckets[0]?.items.map((i) => i.title)).toEqual(['Worksheet 1']);

    const g = await grades();
    const math = g.courseGrades[0]!;
    expect(math).toMatchObject({
      officialGrade: 91,
      changedSinceLastSync: true,
      changeKind: 'grade',
      changeDirection: 'up',
    });
    const byTitle = Object.fromEntries(
      math.assignments.map((a) => [a.title, a.changedSinceLastSync ? a.changeKind : false])
    );
    expect(byTitle).toEqual({
      'Worksheet 1': 'missing',
      'Worksheet 2': false,
      'Worksheet 3': 'new',
    });
    expect(g.changesSinceLastSync).toBe(3);

    const row = await database.collection('slc_assignments').findOne({ externalId: 'a1' });
    expect(row).toMatchObject({ changeKind: 'missing', changedRunId: runId });
    expect(row?.['changedAt']).toBeInstanceOf(Date);
  });

  it('clears the marks on the next sync that changes nothing, without touching the rows', async () => {
    const changedAtBefore = (
      await database.collection('slc_assignments').findOne({
        externalId: 'a1',
      })
    )?.['changedAt'] as Date;
    await sync([
      course,
      assignment('a1', 'Worksheet 1', 'missing', tomorrow),
      assignment('a2', 'Worksheet 2', 'assigned', nextWeek),
      assignment('a3', 'Worksheet 3', 'assigned', nextWeek),
      courseGrade(91),
    ]);

    const b = await board();
    expect(boardMarks(b)).toEqual({
      'Worksheet 1': false,
      'Worksheet 2': false,
      'Worksheet 3': false,
    });
    expect(b.changesSinceLastSync).toBe(0);
    expect((await grades()).courseGrades[0]?.changedSinceLastSync).toBe(false);
    const row = await database.collection('slc_assignments').findOne({ externalId: 'a1' });
    expect(row?.['changedAt']).toEqual(changedAtBefore);
    expect(row?.['changeKind']).toBe('missing');
  });

  it('marks a grade going down, a due date moving, and work no longer missing', async () => {
    await sync([
      course,
      assignment('a1', 'Worksheet 1', 'submitted', tomorrow),
      assignment('a2', 'Worksheet 2', 'assigned', tomorrow),
      assignment('a3', 'Worksheet 3', 'assigned', nextWeek),
      courseGrade(84),
    ]);

    expect(boardMarks(await board())).toEqual({
      'Worksheet 1': 'resolved',
      'Worksheet 2': 'due',
      'Worksheet 3': false,
    });
    expect((await grades()).courseGrades[0]).toMatchObject({
      changedSinceLastSync: true,
      changeKind: 'grade',
      changeDirection: 'down',
    });
  });
});
