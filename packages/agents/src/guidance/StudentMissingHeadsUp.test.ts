/**
 * The student's heads-up after a sync, against a real (in-memory) database with a fake sink:
 * only a child with an active student login is told, within the day's two and quiet hours.
 */

import { MongoMemoryServer } from 'mongodb-memory-server';
import { MongoClient, ObjectId, type Db } from 'mongodb';
import type { INotificationSink, INotificationSinkMessage } from '@scholaracle/interfaces';
import { sendStudentMissingHeadsUp, studentHeadsUpBody } from './StudentMissingHeadsUp';

const FRI_10AM = new Date('2026-12-04T16:00:00.000Z');
/** Thursday 22:30 in Chicago. */
const NIGHT = new Date('2026-12-04T04:30:00.000Z');

describe('the student heads-up', () => {
  let mongo: MongoMemoryServer;
  let client: MongoClient;
  let db: Db;
  let ownerId: ObjectId;
  let loginId: ObjectId;
  let childId: ObjectId;
  let sent: INotificationSinkMessage[];
  let deliveries: number;

  const sink: INotificationSink = {
    send: (message) => {
      sent.push(message);
      return Promise.resolve({ deliveries });
    },
  };
  const tell = (at: Date): ReturnType<typeof sendStudentMissingHeadsUp> =>
    sendStudentMissingHeadsUp(
      { database: db, sink, clock: { now: () => at } },
      childId.toHexString()
    );

  beforeAll(async () => {
    mongo = await MongoMemoryServer.create();
    client = new MongoClient(mongo.getUri());
    await client.connect();
    db = client.db('student_heads_up_test');
  });

  afterAll(async () => {
    await client.close();
    await mongo.stop();
  });

  async function missing(n: number): Promise<void> {
    for (let i = 0; i < n; i += 1) {
      await db.collection('slc_assignments').insertOne({
        userId: ownerId.toHexString(),
        studentId: childId.toHexString(),
        provider: 'canvas',
        adapterId: 'com.canvas.test',
        courseExternalId: 'course-bio',
        externalId: `m-${i}`,
        observedAt: FRI_10AM,
        deletedAt: null,
        record: { title: `Work ${i}`, status: 'missing', dueAt: '2026-12-01T18:00:00.000Z' },
      });
    }
  }

  beforeEach(async () => {
    for (const name of [
      'users',
      'students',
      'slc_assignments',
      'guidance_student_days',
      'guidance_sends',
    ]) {
      await db.collection(name).deleteMany({});
    }
    sent = [];
    deliveries = 1;
    ownerId = new ObjectId();
    loginId = new ObjectId();
    childId = new ObjectId();
    await db.collection('users').insertMany([
      {
        _id: ownerId,
        email: 'parent@example.com',
        role: 'parent',
        timezone: 'America/Chicago',
        preferences: {
          notifications: { quietHours: { enabled: true, start: '22:00', end: '07:00' } },
        },
      },
      { _id: loginId, email: 'kid@example.com', role: 'student', timezone: 'America/Chicago' },
    ]);
    await db.collection('students').insertOne({
      _id: childId,
      userId: ownerId,
      name: 'Kit Example',
      dataSources: [],
      sharedWith: [],
      studentLogin: { userId: loginId.toHexString() },
    });
    await missing(3);
  });

  it('tells a student with a login how many are missing, plainly', async () => {
    expect(await tell(FRI_10AM)).toBe('sent');

    expect(sent).toEqual([
      expect.objectContaining({
        audience: 'student',
        studentId: childId.toHexString(),
        body: '3 assignments are marked missing. Start with the oldest.',
      }),
    ]);
    expect(studentHeadsUpBody(1)).toBe('1 assignment is marked missing. Start with the oldest.');
  });

  it('tells nobody for a child with no student login', async () => {
    await db.collection('students').updateOne({ _id: childId }, { $unset: { studentLogin: '' } });

    expect(await tell(FRI_10AM)).toBe('no_login');
    expect(sent).toHaveLength(0);
  });

  it('tells nobody when the login is suspended or is not a student account', async () => {
    await db.collection('users').updateOne({ _id: loginId }, { $set: { isSuspended: true } });
    expect(await tell(FRI_10AM)).toBe('no_login');

    await db
      .collection('users')
      .updateOne({ _id: loginId }, { $set: { isSuspended: false, role: 'parent' } });
    expect(await tell(FRI_10AM)).toBe('no_login');
    expect(sent).toHaveLength(0);
  });

  it('does not repeat what the per-alert email to the student address already says', async () => {
    await db
      .collection('students')
      .updateOne({ _id: childId }, { $set: { alertEmail: 'KID@example.com' } });

    expect(await tell(FRI_10AM)).toBe('already_told');
    expect(sent).toHaveLength(0);
  });

  it('sends nothing when nothing is missing', async () => {
    await db.collection('slc_assignments').deleteMany({});

    expect(await tell(FRI_10AM)).toBe('nothing_missing');
  });

  it('holds back in quiet hours and sends no message to catch up', async () => {
    expect(await tell(NIGHT)).toBe('quiet');
    expect(sent).toHaveLength(0);
  });

  it('keeps to two a day, shared with the ladder, and gives one back when nobody was reached', async () => {
    expect(await tell(FRI_10AM)).toBe('sent');
    expect(await tell(new Date(FRI_10AM.getTime() + 60_000))).toBe('sent');
    expect(await tell(new Date(FRI_10AM.getTime() + 120_000))).toBe('capped');
    expect(sent).toHaveLength(2);

    // Next day.
    expect(await tell(new Date(FRI_10AM.getTime() + 24 * 3_600_000))).toBe('sent');

    // A send that reached nobody does not use one of the day's two.
    deliveries = 0;
    const day = new Date(FRI_10AM.getTime() + 48 * 3_600_000);
    expect(await tell(day)).toBe('no_login');
    deliveries = 1;
    expect(await tell(day)).toBe('sent');
    expect(await tell(new Date(day.getTime() + 60_000))).toBe('sent');
  });
});
