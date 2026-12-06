import { MongoClient, type Db } from 'mongodb';
import { StudentRepository, type Student } from '@scholaracle/database';
import { createMongoTodaySource } from './mongoTodaySource';

const OWNER = '64b0000000000000000000aa';
const NOW = new Date('2026-12-07T15:00:00.000Z');

/**
 * The student's Today / This week source puts each task's latest-sync mark on it only when
 * the route asks (installed app builds parse these views strictly).
 */
describe('createMongoTodaySource: latest-sync marks', () => {
  let client: MongoClient;
  let db: Db;
  let student: Student;

  beforeAll(async () => {
    client = new MongoClient(process.env['MONGODB_URI'] ?? 'mongodb://localhost:27017');
    await client.connect();
    db = client.db(`today_source_sync_marks_${process.pid}`);
    await db.dropDatabase();
    student = await new StudentRepository(db).create({
      userId: OWNER,
      name: 'Casey Example',
      grade: 8,
      studentId: 'portal-kid',
    });
    await db
      .collection('slc_runs')
      .insertMany([
        { userId: OWNER, sourceId: 'src', runId: 'run-1', status: 'committed', committedAt: NOW },
      ]);
    const row = (externalId: string, status: string, extra: Record<string, unknown> = {}) => ({
      userId: OWNER,
      provider: 'aeries',
      externalId,
      studentExternalId: 'portal-kid',
      courseExternalId: 'math',
      deletedAt: null,
      record: { title: `Worksheet ${externalId}`, status, dueAt: '2026-12-01' },
      ...extra,
    });
    await db
      .collection('slc_assignments')
      .insertMany([
        row('a1', 'missing', { changedRunId: 'run-1', changeKind: 'missing' }),
        row('a2', 'missing', { changedRunId: 'run-0', changeKind: 'new' }),
        row('a3', 'graded', { changedRunId: 'run-1', changeKind: 'grade' }),
      ]);
    // Graded today: it is in "done this week".
    await db
      .collection('slc_assignments')
      .updateOne({ externalId: 'a3' }, { $set: { 'record.gradedAt': NOW.toISOString() } });
  });

  afterAll(async () => {
    await db.dropDatabase();
    await client.close();
  });

  const source = (includeSyncMarks?: boolean) =>
    createMongoTodaySource({
      database: db,
      student,
      baseUrl: 'http://test.example',
      now: NOW,
      timeZone: 'America/Chicago',
      ...(includeSyncMarks !== undefined ? { includeSyncMarks } : {}),
    });

  it('marks what the latest sync of its source changed, when asked', async () => {
    const tasks = await source(true).openTasks();
    const byId = Object.fromEntries(tasks.map((t) => [t.assignmentExternalId, t]));
    expect(byId['a1']).toMatchObject({ changedSinceLastSync: true, changeKind: 'missing' });
    expect(byId['a2']?.changedSinceLastSync).toBe(false);
    expect(byId['a2']).not.toHaveProperty('changeKind');
    const done = await source(true).doneThisWeek();
    expect(done.find((d) => d.assignmentExternalId === 'a3')).toMatchObject({
      changedSinceLastSync: true,
      changeKind: 'grade',
    });
  });

  it('adds no mark keys unless asked', async () => {
    const tasks = await source().openTasks();
    expect(tasks.length).toBeGreaterThan(0);
    for (const task of tasks) {
      expect(task).not.toHaveProperty('changedSinceLastSync');
      expect(task).not.toHaveProperty('changeKind');
    }
  });
});
