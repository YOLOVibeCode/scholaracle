import { MongoClient, type Db } from 'mongodb';
import { StudentRepository } from '@scholaracle/database';
import { syncStudentDataSourcesAfterIngestSuccess } from './syncStudentDataSourcesFromIngest';

describe('syncStudentDataSourcesAfterIngestSuccess', () => {
  let client: MongoClient;
  let database: Db;
  const OWNER = '65f00000000000000000a101';
  const ACTOR = '65f00000000000000000a202';

  beforeAll(async () => {
    client = new MongoClient(process.env['MONGODB_URI'] ?? 'mongodb://localhost:27017');
    await client.connect();
    database = client.db(`stamp_synced_children_${process.pid}`);
  });

  afterAll(async () => {
    await database.dropDatabase();
    await client.close();
  });

  it('stamps only the child the sync read, and records who synced', async () => {
    await database.dropDatabase();
    const students = new StudentRepository(database);
    const maya = await students.create({
      userId: OWNER,
      name: 'Maya',
      grade: 7,
      studentId: 'skyward:stamp-maya',
    });
    const leo = await students.create({
      userId: OWNER,
      name: 'Leo',
      grade: 9,
      studentId: 'aeries:stamp-leo',
    });
    const committedAt = new Date('2026-11-28T18:00:00.000Z');
    await syncStudentDataSourcesAfterIngestSuccess({
      database,
      dataUserId: OWNER,
      sourceId: 'src-skyward',
      runId: 'run-1',
      committedAt,
      actorUserId: ACTOR,
      opCount: 4,
      coverage: {
        students: [
          {
            studentExternalId: 'stamp-maya',
            courses: 1,
            coursesWithGrade: 1,
            coursesWithAssignments: 1,
            attendanceRows: 0,
            teacherEmails: 0,
            gaps: [],
          },
        ],
      },
    });

    const mayaAfter = await students.findById(maya._id!.toHexString());
    const leoAfter = await students.findById(leo._id!.toHexString());
    expect(mayaAfter?.dataSources).toHaveLength(1);
    expect(mayaAfter?.dataSources[0]?.lastSuccessAt).toEqual(committedAt);
    expect(mayaAfter?.dataSources[0]?.lastSyncedByUserId).toBe(ACTOR);
    expect(leoAfter?.dataSources).toEqual([]);
  });
});
