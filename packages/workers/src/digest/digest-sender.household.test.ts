/**
 * Digest email is one per recipient per child, with that child's grades only.
 */

import { MongoClient, type Db } from 'mongodb';
import { StudentRepository, EmailDigestPendingRepository } from '@scholaracle/database';
import { DigestSender } from './digest-sender';
import type { IEmailTransport } from './interfaces';

describe('DigestSender per child', () => {
  const OWNER = 'digest-owner@test.com';
  let client: MongoClient;
  let database: Db;
  let ownerId = '';
  let mayaId = '';
  let leoId = '';

  beforeAll(async () => {
    client = new MongoClient(process.env['MONGODB_URI'] ?? 'mongodb://localhost:27017');
    await client.connect();
    database = client.db(`digest_per_child_${process.pid}`);
    const students = new StudentRepository(database);
    ownerId = '65f00000000000000000d101';
    const maya = await students.create({
      userId: ownerId,
      name: 'Maya',
      grade: 7,
      studentId: 'skyward:digest-maya',
    });
    const leo = await students.create({
      userId: ownerId,
      name: 'Leo',
      grade: 9,
      studentId: 'digest-leo',
    });
    mayaId = maya._id?.toString() ?? '';
    leoId = leo._id?.toString() ?? '';

    await database.collection('slc_courses').insertMany([
      {
        userId: ownerId,
        externalId: 'maya-history',
        studentExternalId: 'digest-maya',
        deletedAt: null,
        record: { title: 'Maya History' },
      },
      {
        userId: ownerId,
        externalId: 'leo-biology',
        studentExternalId: 'digest-leo',
        deletedAt: null,
        record: { title: 'Leo Biology' },
      },
    ]);
    await database.collection('slc_grade_snapshots').insertMany([
      {
        userId: ownerId,
        studentId: mayaId,
        studentExternalId: 'digest-maya',
        courseExternalId: 'maya-history',
        deletedAt: null,
        record: { percentGrade: 91, courseExternalId: 'maya-history' },
      },
      {
        userId: ownerId,
        studentId: leoId,
        studentExternalId: 'digest-leo',
        courseExternalId: 'leo-biology',
        deletedAt: null,
        record: { percentGrade: 72, courseExternalId: 'leo-biology' },
      },
    ]);
  });

  afterAll(async () => {
    await database.dropDatabase();
    await client.close();
  });

  it("puts only that child's grades in each email and leaves unsent items queued", async () => {
    const pending = new EmailDigestPendingRepository(database);
    await database.collection('email_digest_pending').deleteMany({ userId: ownerId });
    await pending.add({
      userId: ownerId,
      recipientEmail: OWNER,
      alertType: 'missing_assignment',
      severity: 'high',
      subject: 'Maya missing',
      body: 'Maya essay is missing',
      studentName: 'Maya',
      studentId: mayaId,
      createdAt: new Date(),
    });
    await pending.add({
      userId: ownerId,
      recipientEmail: OWNER,
      alertType: 'missing_assignment',
      severity: 'high',
      subject: 'Leo missing',
      body: 'Leo lab is missing',
      studentName: 'Leo',
      studentId: leoId,
      createdAt: new Date(),
    });

    const sent: Array<{ to: string; html: string }> = [];
    const transport: IEmailTransport = {
      send: async (msg) => {
        sent.push({ to: msg.to, html: msg.html });
        return {};
      },
    };
    const commLogRepo = { create: jest.fn().mockResolvedValue(undefined) };
    const sender = new DigestSender(
      database,
      transport,
      'from@test.com',
      'Test',
      'https://example.com',
      pending,
      commLogRepo
    );

    await sender.sendDigestForUser(ownerId);

    expect(sent).toHaveLength(2);
    const mayaMail = sent.find((m) => m.html.includes('Maya essay is missing'));
    const leoMail = sent.find((m) => m.html.includes('Leo lab is missing'));
    expect(mayaMail).toBeDefined();
    expect(leoMail).toBeDefined();
    expect(mayaMail?.html).toContain('Maya History');
    expect(mayaMail?.html).not.toContain('Leo Biology');
    expect(leoMail?.html).toContain('Leo Biology');
    expect(leoMail?.html).not.toContain('Maya History');
    expect(await pending.findByUserId(ownerId)).toEqual([]);
  });
});
