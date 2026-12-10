import { MongoClient, ObjectId, type Db } from 'mongodb';
import { StudentRepository } from '@scholaracle/database';
import type { ISlcDeltaOp } from '@scholaracle/contracts';
import {
  assertIngestWithinStudentPlanLimit,
  countNewStudentsRequiredByIngestOps,
  studentPlanLimitRefusal,
} from './studentPlanLimit';

describe('studentPlanLimit', () => {
  let client: MongoClient;
  let database: Db;

  beforeAll(async () => {
    const uri = process.env['MONGODB_URI'] ?? 'mongodb://localhost:27017';
    client = new MongoClient(uri);
    await client.connect();
    database = client.db('scholaracle_test_student_plan_limit');
  });

  afterAll(async () => {
    await database.dropDatabase();
    await client.close();
  });

  beforeEach(async () => {
    await database.collection('students').deleteMany({});
    await database.collection('subscriptions').deleteMany({});
  });

  const assignmentOp = (studentExternalId: string): ISlcDeltaOp => ({
    op: 'upsert',
    entity: 'assignment',
    key: {
      provider: 'canvas',
      adapterId: 'com.instructure.canvas',
      externalId: `ext-${studentExternalId}`,
      studentExternalId,
      institutionExternalId: 'inst-1',
      courseExternalId: 'course-1',
    },
    observedAt: new Date().toISOString(),
    record: { title: 'HW', dueAt: new Date().toISOString(), status: 'missing', pointsPossible: 10 },
  });

  it('counts new external ids not already stored', async () => {
    const userId = new ObjectId().toHexString();
    const repo = new StudentRepository(database);
    await repo.create({ userId, name: 'Kid A', studentId: 'kid-a', dataSources: [] });

    const newCount = await countNewStudentsRequiredByIngestOps(database, userId, [
      assignmentOp('kid-a'),
      assignmentOp('kid-b'),
    ]);
    expect(newCount).toBe(1);
  });

  it('throws PLAN_LIMIT when a free account would exceed the cap', async () => {
    const userId = new ObjectId().toHexString();
    const repo = new StudentRepository(database);
    await repo.create({ userId, name: 'Kid A', studentId: 'kid-a', dataSources: [] });

    await expect(
      assertIngestWithinStudentPlanLimit(database, userId, [assignmentOp('kid-b')])
    ).rejects.toMatchObject({
      code: 'PLAN_LIMIT',
      currentCount: 1,
      maxStudents: 1,
    });
  });

  it('does not count students shared with the account (sharing-spec §4.6)', async () => {
    const coParent = new ObjectId().toHexString();
    const owner = new ObjectId().toHexString();
    const repo = new StudentRepository(database);
    // Three students owned by someone else and shared with the free-plan co-parent.
    for (const name of ['Ava', 'Christian', 'Gideon']) {
      await repo.create({
        userId: owner,
        name,
        studentId: name.toLowerCase(),
        dataSources: [],
        sharedWith: [
          {
            userId: coParent,
            email: 'co@example.com',
            role: 'parent',
            status: 'accepted',
            invitedAt: new Date(),
          },
        ],
      });
    }

    // Her own first child fits in the free cap of one.
    await expect(
      assertIngestWithinStudentPlanLimit(database, coParent, [assignmentOp('own-kid')])
    ).resolves.toBeUndefined();

    // Shared students are not "hers" for the newness check either.
    expect(
      await countNewStudentsRequiredByIngestOps(database, coParent, [assignmentOp('own-kid')])
    ).toBe(1);
  });

  describe('studentPlanLimitRefusal', () => {
    const FAR_FUTURE = new Date('2099-01-01T00:00:00Z');

    async function addOwnedStudents(userId: string, count: number): Promise<void> {
      const repo = new StudentRepository(database);
      for (let i = 0; i < count; i += 1) {
        await repo.create({ userId, name: `Kid ${i}`, studentId: `kid-${i}`, dataSources: [] });
      }
    }

    async function setSubscription(userId: string, plan: string, status: string): Promise<void> {
      const now = new Date();
      await database.collection('subscriptions').insertOne({
        userId,
        plan,
        status,
        billingCycle: 'monthly',
        currentPeriodStart: now,
        currentPeriodEnd: FAR_FUTURE,
        cancelAtPeriodEnd: false,
        createdAt: now,
        updatedAt: now,
      });
    }

    it('lets a free account add its first student', async () => {
      const userId = new ObjectId().toHexString();

      expect(await studentPlanLimitRefusal(database, userId)).toBeNull();
    });

    it('refuses a second student on the free plan and says why', async () => {
      const userId = new ObjectId().toHexString();
      await addOwnedStudents(userId, 1);

      expect(await studentPlanLimitRefusal(database, userId)).toEqual({
        success: false,
        error: 'Your free plan allows up to 1 student. Upgrade to add more.',
        code: 'PLAN_LIMIT_REACHED',
        currentPlan: 'free',
        maxStudents: 1,
        currentCount: 1,
      });
    });

    it('follows the paid plan: Family has room until its fifth student', async () => {
      const userId = new ObjectId().toHexString();
      await setSubscription(userId, 'family', 'active');
      await addOwnedStudents(userId, 4);

      expect(await studentPlanLimitRefusal(database, userId)).toBeNull();

      await new StudentRepository(database).create({
        userId,
        name: 'Kid 4',
        studentId: 'kid-4',
        dataSources: [],
      });
      expect(await studentPlanLimitRefusal(database, userId)).toMatchObject({
        currentPlan: 'family',
        maxStudents: 5,
        currentCount: 5,
      });
    });

    it('gives a paused subscription the free limit', async () => {
      const userId = new ObjectId().toHexString();
      await setSubscription(userId, 'family', 'paused');
      await addOwnedStudents(userId, 1);

      expect(await studentPlanLimitRefusal(database, userId)).toMatchObject({
        currentPlan: 'free',
        maxStudents: 1,
      });
    });

    it('does not count students shared with the account', async () => {
      const coParent = new ObjectId().toHexString();
      const owner = new ObjectId().toHexString();
      await new StudentRepository(database).create({
        userId: owner,
        name: 'Shared Kid',
        studentId: 'shared-kid',
        dataSources: [],
        sharedWith: [
          {
            userId: coParent,
            email: 'co@example.com',
            role: 'parent',
            status: 'accepted',
            invitedAt: new Date(),
          },
        ],
      });

      expect(await studentPlanLimitRefusal(database, coParent)).toBeNull();
    });
  });
});
