import { MongoClient, type Db } from 'mongodb';
import { SlcBindingRepository, StudentRepository, type Student } from '@scholaracle/database';
import { slcQueryForChild, slcRowsOfChildren } from './slcStudentRows';

describe('slcRowsOfChildren', () => {
  const OWNER = '65f0000000000000000000d1';
  const OTHER_ACCOUNT = '65f0000000000000000000d2';
  const MAYA_ROWS = [
    'Maya essay',
    'Maya linked worksheet',
    'Maya quiz from her second portal',
    'Maya worksheet synced after linking',
  ];
  let client: MongoClient;
  let db: Db;
  let maya: Student;
  let leo: Student;

  async function titlesOf(children: readonly Student[]): Promise<string[]> {
    const rows = await slcRowsOfChildren(db, OWNER, children);
    const docs = await db
      .collection('slc_assignments')
      .find({ deletedAt: null, $or: rows })
      .toArray();
    return docs.map((doc) => String(doc['title'])).sort();
  }

  beforeAll(async () => {
    client = new MongoClient(process.env['MONGODB_URI'] ?? 'mongodb://localhost:27017');
    await client.connect();
    db = client.db(`slc_rows_of_children_${process.pid}`);
  });

  afterAll(async () => {
    await db.dropDatabase();
    await client.close();
  });

  beforeEach(async () => {
    await db.dropDatabase();
    const students = new StudentRepository(db);
    maya = await students.create({
      userId: OWNER,
      name: 'Maya',
      grade: 7,
      studentId: 'skyward:maya',
    });
    leo = await students.create({ userId: OWNER, name: 'Leo', grade: 9, studentId: 'leo' });
    const mayaId = maya._id?.toString() ?? '';

    await new SlcBindingRepository(db).upsert({
      userId: OWNER,
      portalAccountId: 'portal-2',
      studentId: mayaId,
      sourceId: 'source-2',
      studentExternalId: 'maya-portal-2',
    });
    await db.collection('slc_pending_student_reconciliation').insertMany([
      { userId: OWNER, studentExternalId: 'maya-before-linking', linkedStudentId: mayaId },
      { userId: OTHER_ACCOUNT, studentExternalId: 'leo', linkedStudentId: mayaId },
    ]);

    const owned = { userId: OWNER, deletedAt: null };
    await db.collection('slc_assignments').insertMany([
      { ...owned, title: 'Maya essay', studentExternalId: 'maya' },
      { ...owned, title: 'Maya linked worksheet', studentId: mayaId, studentExternalId: 'old-id' },
      {
        ...owned,
        title: 'Maya worksheet synced after linking',
        studentExternalId: 'maya-before-linking',
      },
      { ...owned, title: 'Maya quiz from her second portal', studentExternalId: 'maya-portal-2' },
      { ...owned, title: 'Leo lab report', studentExternalId: 'leo' },
      { ...owned, title: 'Unassigned reading log', studentExternalId: null },
      {
        userId: OTHER_ACCOUNT,
        deletedAt: null,
        title: 'Another family',
        studentExternalId: 'maya',
      },
    ]);
  });

  it("finds a child's rows by their own id and by every portal id they carry, in the owner's account only", async () => {
    expect(await titlesOf([maya])).toEqual(MAYA_ROWS);
  });

  it('covers several children at once and still leaves out rows tied to no child', async () => {
    expect(await titlesOf([maya, leo])).toEqual([...MAYA_ROWS, 'Leo lab report'].sort());
  });

  it('gives no clauses for no children', async () => {
    expect(await slcRowsOfChildren(db, OWNER, [])).toEqual([]);
  });

  it('wraps one child as a find filter', async () => {
    const filter = await slcQueryForChild(db, maya);
    expect(filter).toEqual({ deletedAt: null, $or: await slcRowsOfChildren(db, OWNER, [maya]) });
  });
});
