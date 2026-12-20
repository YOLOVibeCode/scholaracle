/**
 * A grading period the school names stays visible after the next one starts: grade snapshots
 * that carry `termName`/`termStart`/`termEnd` become one grade per period on the grades route.
 */
import request from 'supertest';
import express, { type Express } from 'express';
import { MongoClient, ObjectId, type Db } from 'mongodb';
import { AuthService } from '@scholaracle/auth';
import type { IStudentGradesResponse } from '@scholaracle/contracts';
import { studentsRouter } from './students';
import { ingestV1Router } from '../ingest/v1/ingest';
import { authMiddleware } from '../../middleware/auth';
import { requireParent } from '../../middleware/requireRole';
import { createErrorHandler } from '../../middleware/errorHandler';

const PORTAL_KID = 'portal-kid-1';
const INSTITUTION = 'district.example.net';
const SOURCE = 'src-skyward';

describe('one grade per grading period', () => {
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
    database = client.db('scholaracle_test_term_grades');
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

    const reg = await authService.register('terms-parent@test.com', 'password123', 'Parent');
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

  function courseGrade(
    percentGrade: number,
    asOfDate: string,
    term?: { termName: string; termStart: string; termEnd: string }
  ): unknown {
    return {
      op: 'upsert',
      entity: 'gradeSnapshot',
      key: key('skyward-grade-math', { courseExternalId: 'math' }),
      observedAt: new Date().toISOString(),
      record: { courseExternalId: 'math', percentGrade, asOfDate, ...term },
    };
  }

  const work = {
    op: 'upsert',
    entity: 'assignment',
    key: key('skyward-assign-1-quiz-2026-12-01', { courseExternalId: 'math' }),
    observedAt: new Date().toISOString(),
    record: {
      title: 'Quiz',
      dueAt: '2026-12-01T17:59:00Z',
      status: 'graded',
      pointsEarned: 8,
      pointsPossible: 10,
    },
  };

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

  async function grades(): Promise<IStudentGradesResponse> {
    const res = await request(app)
      .get(`/api/students/${studentId}/grades`)
      .set('Authorization', `Bearer ${parentToken}`)
      .expect(200);
    return res.body as IStudentGradesResponse;
  }

  const second = { termName: '2ND', termStart: '2026-10-13', termEnd: '2026-12-18' };
  const third = { termName: '3RD', termStart: '2027-01-05', termEnd: '2027-03-12' };

  it("keeps a closed period's last grade after the next period starts", async () => {
    await sync([course, work, courseGrade(70, '2026-11-20', second)]);
    await sync([course, work, courseGrade(65, '2026-12-18', second)]);
    await sync([course, work, courseGrade(100, '2027-01-08', third)]);

    const g = await grades();
    const math = g.courseGrades[0];
    expect(math?.officialGrade).toBe(100);
    expect(math?.termGrades).toEqual([
      { ...third, percentGrade: 100, asOfDate: '2027-01-08' },
      { ...second, percentGrade: 65, asOfDate: '2026-12-18' },
    ]);
  });

  it('a grade that names no period does not add one', async () => {
    await sync([course, work, courseGrade(88, '2027-02-01')]);
    const g = await grades();
    const math = g.courseGrades[0];
    expect(math?.officialGrade).toBe(88);
    expect(math?.termGrades?.map((t) => t.termName)).toEqual(['3RD', '2ND']);
  });

  it("keeps the earlier period's work out of the running period's totals, but listed", async () => {
    const newWork = {
      op: 'upsert',
      entity: 'assignment',
      key: key('skyward-assign-1-test-2027-01-07', { courseExternalId: 'math' }),
      observedAt: new Date().toISOString(),
      record: {
        title: 'Test',
        dueAt: '2027-01-07T17:59:00Z',
        status: 'graded',
        pointsEarned: 10,
        pointsPossible: 10,
      },
    };
    await sync([course, work, newWork, courseGrade(100, '2027-01-09', third)]);

    const math = (await grades()).courseGrades[0]!;
    expect(math.totalAssignments).toBe(1);
    expect(math.totalPointsPossible).toBe(10);
    expect(math.totalPointsEarned).toBe(10);
    const byTitle = Object.fromEntries(math.assignments.map((a) => [a.title, a.fromEarlierTerm]));
    expect(byTitle).toEqual({ Quiz: true, Test: undefined });
  });
  it('returns the latest semester, exam and final marks the school posted', async () => {
    const withMarks = (marks: Record<string, string>): unknown => {
      const op = courseGrade(88, '2027-02-02', third) as { record: Record<string, unknown> };
      return { ...op, record: { ...op.record, periodGrades: marks } };
    };
    await sync([course, work, withMarks({ SM1: '70' })]);
    await sync([course, work, withMarks({ SM1: '72', EX1: '90', toolonglabel1: '1' })]);
    const g = await grades();
    expect(g.courseGrades[0]?.periodGrades).toEqual([
      { label: 'SM1', value: '72' },
      { label: 'EX1', value: '90' },
    ]);
  });
  describe('low-grade alerts wait for enough graded work in the period', () => {
    const sciCourse = {
      op: 'upsert',
      entity: 'course',
      key: key('sci'),
      observedAt: new Date().toISOString(),
      record: { title: 'Science' },
    };
    const sciGrade = {
      op: 'upsert',
      entity: 'gradeSnapshot',
      key: key('skyward-grade-sci', { courseExternalId: 'sci' }),
      observedAt: new Date().toISOString(),
      record: { courseExternalId: 'sci', percentGrade: 60, asOfDate: '2026-12-10', ...second },
    };
    const gradedWork = (n: number): unknown => ({
      op: 'upsert',
      entity: 'assignment',
      key: key(`skyward-assign-sci-${n}`, { courseExternalId: 'sci' }),
      observedAt: new Date().toISOString(),
      record: {
        title: `Lab ${n}`,
        dueAt: `2026-11-0${n}T17:59:00Z`,
        status: 'graded',
        pointsEarned: 5,
        pointsPossible: 10,
      },
    });

    async function alertTypesFor(): Promise<string[]> {
      await database.collection('email_digest_pending').deleteMany({});
      await request(app)
        .post(`/api/students/${studentId}/send-digest`)
        .set('Authorization', `Bearer ${parentToken}`)
        .send({ send: false })
        .expect(200);
      const rows = await database
        .collection('email_digest_pending')
        .find({ body: /Science/ })
        .toArray();
      return rows.map((r) => r['alertType'] as string);
    }

    it('says nothing about a low grade built on one or two scores', async () => {
      await sync([sciCourse, sciGrade, gradedWork(1), gradedWork(2)]);
      expect(await alertTypesFor()).not.toContain('failing_grade');
    });

    it('alerts once three scores in the period are graded', async () => {
      await sync([sciCourse, sciGrade, gradedWork(1), gradedWork(2), gradedWork(3)]);
      expect(await alertTypesFor()).toContain('failing_grade');
    });
  });
});
