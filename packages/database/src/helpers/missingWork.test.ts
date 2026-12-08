import { MongoClient, type Db } from 'mongodb';
import { explainMissingWork, loadCurrentMissingWork, stillCountsAsMissing } from './missingWork';

const OWNER = 'owner-missing-work';
const CHILD = { userId: OWNER, studentExternalId: 'stu-kit' };
const FILTER = { deletedAt: null, $or: [CHILD] };
const NOW = new Date('2026-12-04T22:00:00.000Z');
const ZONE = 'America/Chicago';

interface IRow {
  readonly externalId: string;
  readonly title: string;
  readonly status: string;
  readonly dueAt?: string;
  readonly provider?: string;
  readonly courseExternalId?: string;
  readonly termExternalId?: string;
  readonly studentExternalId?: string;
  readonly observedAt?: Date;
}

function row(input: IRow): Record<string, unknown> {
  return {
    userId: OWNER,
    provider: input.provider ?? 'canvas',
    adapterId: `com.${input.provider ?? 'canvas'}.test`,
    studentExternalId: input.studentExternalId ?? CHILD.studentExternalId,
    courseExternalId: input.courseExternalId ?? 'course-bio',
    externalId: input.externalId,
    observedAt: input.observedAt ?? NOW,
    deletedAt: null,
    record: {
      title: input.title,
      status: input.status,
      ...(input.dueAt !== undefined ? { dueAt: input.dueAt } : {}),
      ...(input.termExternalId !== undefined ? { termExternalId: input.termExternalId } : {}),
    },
  };
}

describe('stillCountsAsMissing', () => {
  const context = {
    termEndDates: new Map([
      ['term-fall', '2026-12-20'],
      ['term-summer', '2026-08-01'],
    ]),
    semesterStartYmd: '2026-08-15',
    now: NOW,
  };

  it('counts work whose term is open or unknown', () => {
    expect(
      stillCountsAsMissing({ assignmentExternalId: 'a', termExternalId: 'term-fall' }, context)
    ).toBe(true);
    expect(stillCountsAsMissing({ assignmentExternalId: 'a' }, context)).toBe(true);
  });

  it('does not count work whose term has ended', () => {
    expect(
      stillCountsAsMissing({ assignmentExternalId: 'a', termExternalId: 'term-summer' }, context)
    ).toBe(false);
  });

  it('does not count Skyward work from before the semester, only Skyward work', () => {
    expect(
      stillCountsAsMissing(
        { assignmentExternalId: 'skyward-missing-essay-2026-05-01', dueAt: '2026-05-01' },
        context
      )
    ).toBe(false);
    expect(
      stillCountsAsMissing({ assignmentExternalId: 'canvas-1', dueAt: '2026-05-01' }, context)
    ).toBe(true);
  });
});

describe('loadCurrentMissingWork', () => {
  let client: MongoClient;
  let database: Db;

  beforeAll(async () => {
    client = new MongoClient(process.env['MONGODB_URI'] ?? 'mongodb://localhost:27017');
    await client.connect();
    database = client.db('scholaracle_test_missing_work');
  });

  afterAll(async () => {
    await database.dropDatabase();
    await client.close();
  });

  beforeEach(async () => {
    for (const name of ['slc_assignments', 'slc_courses', 'slc_academic_terms']) {
      await database.collection(name).deleteMany({});
    }
    await database.collection('slc_courses').insertOne({
      userId: OWNER,
      externalId: 'course-bio',
      deletedAt: null,
      record: { name: 'Biology' },
    });
    await database.collection('slc_academic_terms').insertMany([
      {
        userId: OWNER,
        externalId: 'term-fall',
        deletedAt: null,
        record: { startDate: '2026-08-15', endDate: '2026-12-20' },
      },
      {
        userId: OWNER,
        externalId: 'term-summer',
        deletedAt: null,
        record: { startDate: '2026-06-01', endDate: '2026-08-01' },
      },
    ]);
  });

  const load = (): ReturnType<typeof loadCurrentMissingWork> =>
    loadCurrentMissingWork(database, {
      filter: FILTER,
      dataUserId: OWNER,
      timeZone: ZONE,
      now: NOW,
    });

  it('lists what the board counts as missing, most overdue first, with course names', async () => {
    await database.collection('slc_assignments').insertMany([
      row({
        externalId: 'c-1',
        title: 'Lab report',
        status: 'missing',
        dueAt: '2026-12-01T18:00:00.000Z',
      }),
      row({
        externalId: 'c-2',
        title: 'Cell diagram',
        status: 'missing',
        dueAt: '2026-11-20T18:00:00.000Z',
      }),
      row({
        externalId: 'c-3',
        title: 'Quiz',
        status: 'graded',
        dueAt: '2026-11-21T05:00:00.000Z',
      }),
      row({
        externalId: 'c-4',
        title: 'Late essay',
        status: 'late',
        dueAt: '2026-11-21T05:00:00.000Z',
      }),
      row({
        externalId: 'c-5',
        title: 'Old summer work',
        status: 'missing',
        termExternalId: 'term-summer',
      }),
      // Another child of the same owner is not this child's work.
      row({
        externalId: 'c-6',
        title: 'Not mine',
        status: 'missing',
        studentExternalId: 'stu-other',
      }),
    ]);

    const work = await load();

    expect(work.map((w) => w.title)).toEqual(['Cell diagram', 'Lab report']);
    expect(work[0]).toMatchObject({
      assignmentExternalId: 'c-2',
      course: 'Biology',
      rawDueAt: '2026-11-20T18:00:00.000Z',
      daysAgo: 14,
    });
  });

  it('counts a piece of Skyward work once, and not last semester’s', async () => {
    await database.collection('slc_assignments').insertMany([
      row({
        provider: 'skyward',
        externalId: 'skyward-missing-unit-quiz-2026-12-01',
        title: 'Unit Quiz',
        status: 'missing',
        dueAt: '2026-12-01',
        courseExternalId: 'sky-alg',
      }),
      row({
        provider: 'skyward',
        externalId: 'skyward-assign-9-unit-quiz-2026-12-01',
        title: 'Unit Quiz',
        status: 'missing',
        dueAt: '2026-12-01',
        courseExternalId: 'sky-alg',
      }),
      row({
        provider: 'skyward',
        externalId: 'skyward-missing-old-essay-2026-05-01',
        title: 'Old essay',
        status: 'missing',
        dueAt: '2026-05-01',
        courseExternalId: 'sky-alg',
      }),
    ]);

    const work = await load();

    expect(work).toHaveLength(1);
    expect(work[0]).toMatchObject({ title: 'Unit Quiz', course: 'sky-alg' });
  });

  it('reads a date with no time as due at the end of that day in the family’s zone', async () => {
    await database.collection('slc_assignments').insertOne(
      row({
        provider: 'aeries',
        externalId: 'ae-1',
        title: 'Reading log',
        status: 'missing',
        dueAt: '2026-12-03',
      })
    );

    const [work] = await load();

    // 11:59 pm on Dec 3 in Chicago is 05:59 on Dec 4 UTC; one local day before Dec 4.
    expect(work?.dueAt?.toISOString()).toBe('2026-12-04T05:59:00.000Z');
    expect(work?.daysAgo).toBe(1);
  });

  it('is empty when nothing is missing', async () => {
    await database
      .collection('slc_assignments')
      .insertOne(row({ externalId: 'c-1', title: 'Done', status: 'submitted' }));
    expect(await load()).toEqual([]);
  });
});

describe('explainMissingWork', () => {
  let client: MongoClient;
  let database: Db;
  const EARLIER = new Date('2026-12-03T22:00:00.000Z');

  beforeAll(async () => {
    client = new MongoClient(process.env['MONGODB_URI'] ?? 'mongodb://localhost:27017');
    await client.connect();
    database = client.db('scholaracle_test_missing_explain');
  });

  afterAll(async () => {
    await database.dropDatabase();
    await client.close();
  });

  beforeEach(async () => {
    for (const name of ['slc_assignments', 'slc_courses', 'slc_academic_terms']) {
      await database.collection(name).deleteMany({});
    }
    await database.collection('slc_academic_terms').insertMany([
      {
        userId: OWNER,
        externalId: 'term-fall',
        deletedAt: null,
        record: { startDate: '2026-08-15', endDate: '2026-12-20' },
      },
      {
        userId: OWNER,
        externalId: 'term-summer',
        deletedAt: null,
        record: { startDate: '2026-06-01', endDate: '2026-08-01' },
      },
    ]);
  });

  it('gives each row marked missing a verdict, and counts what the loader counts', async () => {
    await database.collection('slc_assignments').insertMany([
      row({ externalId: 'c-1', title: 'Lab report', status: 'missing', dueAt: '2026-12-01' }),
      row({ externalId: 'c-2', title: 'Quiz', status: 'graded' }),
      row({
        externalId: 'c-3',
        title: 'Summer work',
        status: 'missing',
        termExternalId: 'term-summer',
      }),
      // Skyward listed this on the earlier sync and stopped listing it on the latest.
      row({
        provider: 'skyward',
        externalId: 'skyward-missing-old-list-2026-11-20',
        title: 'Turned in since',
        status: 'missing',
        dueAt: '2026-11-20',
        observedAt: EARLIER,
      }),
      row({
        provider: 'skyward',
        externalId: 'skyward-missing-still-listed-2026-12-01',
        title: 'Still listed',
        status: 'missing',
        dueAt: '2026-12-01',
      }),
      // Skyward work from before this semester started.
      row({
        provider: 'skyward',
        externalId: 'skyward-missing-spring-2026-05-01',
        title: 'Spring essay',
        status: 'missing',
        dueAt: '2026-05-01',
      }),
    ]);

    const input = { filter: FILTER, dataUserId: OWNER, timeZone: ZONE, now: NOW };
    const explanation = await explainMissingWork(database, input);
    const counted = await loadCurrentMissingWork(database, input);

    expect(explanation.counted).toBe(counted.length);
    expect(explanation.markedMissing).toBe(5);
    expect(explanation.statusCounts).toEqual({ missing: 5, graded: 1 });
    const verdicts = Object.fromEntries(explanation.rows.map((r) => [r.title, r.verdict]));
    expect(verdicts).toEqual({
      'Lab report': 'counts',
      'Summer work': 'term-ended',
      'Turned in since': 'stale-list-row',
      'Still listed': 'counts',
      'Spring essay': 'before-current-semester',
    });
    expect(explanation.byVerdict).toEqual({
      counts: 2,
      'term-ended': 1,
      'stale-list-row': 1,
      'before-current-semester': 1,
    });
  });

  it('says so when nothing is marked missing', async () => {
    const explanation = await explainMissingWork(database, {
      filter: FILTER,
      dataUserId: OWNER,
      timeZone: ZONE,
      now: NOW,
    });
    expect(explanation).toMatchObject({ markedMissing: 0, counted: 0, rows: [] });
  });
});
