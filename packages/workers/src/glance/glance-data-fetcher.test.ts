import { MongoClient, type Db } from 'mongodb';
import { fetchGlanceData } from './glance-data-fetcher';

const OWNER = 'owner-glance-skyward';
const DAY_MS = 24 * 60 * 60 * 1000;
const ymd = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

describe('fetchGlanceData: Skyward missing work', () => {
  let client: MongoClient;
  let database: Db;

  beforeAll(async () => {
    client = new MongoClient(process.env['MONGODB_URI'] ?? 'mongodb://localhost:27017');
    await client.connect();
    database = client.db('scholaracle_test_glance_skyward');
  });

  afterAll(async () => {
    await database.dropDatabase();
    await client.close();
  });

  it('counts doubled work once and leaves out what Skyward stopped listing or a past term owns', async () => {
    const now = Date.now();
    // Another provider's term dates the semester; Skyward rows carry no term.
    await database.collection('slc_academic_terms').insertOne({
      userId: OWNER,
      externalId: 'term-current',
      deletedAt: null,
      record: { startDate: ymd(now - 30 * DAY_MS), endDate: ymd(now + 60 * DAY_MS) },
    });
    const latest = new Date(now - 60 * 60 * 1000);
    const row = (
      externalId: string,
      title: string,
      dueAt: string,
      extra: Record<string, unknown> = {}
    ): Record<string, unknown> => ({
      userId: OWNER,
      provider: 'skyward',
      adapterId: 'skyward',
      studentExternalId: 'stu-casey',
      courseExternalId: 'skyward-course-ALG',
      externalId,
      observedAt: latest,
      deletedAt: null,
      record: { title, status: 'missing', dueAt },
      ...extra,
    });
    const quizDue = ymd(now - 25 * DAY_MS);
    const labDue = ymd(now - 20 * DAY_MS);
    const essayDue = ymd(now - 50 * DAY_MS);
    await database.collection('slc_assignments').insertMany([
      row(`skyward-missing-unit-quiz-3-${quizDue}`, 'Unit Quiz', quizDue),
      row(`skyward-assign-3-unit-quiz-${quizDue}`, 'Unit Quiz', quizDue),
      row(`skyward-missing-lab-report-3-${labDue}`, 'Lab Report', labDue, {
        observedAt: new Date(now - 8 * DAY_MS),
      }),
      row(`skyward-assign-3-old-essay-${essayDue}`, 'Old Essay', essayDue),
      // Other providers keep today's behavior, even for last term's work.
      row('canvas-old-1', 'Old Canvas Essay', essayDue, {
        provider: 'canvas',
        adapterId: 'canvas',
      }),
    ]);

    const data = await fetchGlanceData(
      database,
      {
        id: 'student-1',
        name: 'Casey Example',
        rows: [{ userId: OWNER, studentExternalId: 'stu-casey' }],
        ownerUserId: OWNER,
      },
      ''
    );

    expect(data.missingAssignments.map((m) => m.assignmentExternalId)).toEqual([
      `skyward-assign-3-unit-quiz-${quizDue}`,
      'canvas-old-1',
    ]);
  });
});
