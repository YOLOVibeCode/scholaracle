import request from 'supertest';
import express, { type Express } from 'express';
import { MongoClient, type Db } from 'mongodb';
import { AuthService } from '@scholaracle/auth';
import { StudentRepository } from '@scholaracle/database';
import { studentsRouter } from './students';
import { authMiddleware } from '../../middleware/auth';
import { createErrorHandler } from '../../middleware/errorHandler';

describe('GET /api/students/:id/messages', () => {
  let app: Express;
  let database: Db;
  let mongoClient: MongoClient;
  let authService: AuthService;

  beforeAll(async () => {
    const mongodbUri = process.env['MONGODB_URI'] ?? 'mongodb://localhost:27017';
    const dbName = process.env['MONGODB_DB_NAME'] ?? 'scholaracle_test';
    mongoClient = new MongoClient(mongodbUri);
    await mongoClient.connect();
    database = mongoClient.db(dbName);
    authService = new AuthService(database);
    app = express();
    app.use(express.json());
    app.use(
      '/api/students',
      authMiddleware(authService),
      studentsRouter({ database, baseUrl: 'http://test.example' })
    );
    app.use(createErrorHandler());
  });

  afterAll(async () => {
    await mongoClient.close();
  });

  it('returns only the requested child messages, and hides them from an adult who cannot see that child', async () => {
    await database.collection('users').deleteMany({
      email: { $in: ['priya-msg@test.com', 'rupert-msg@test.com'] },
    });
    await database.collection('students').deleteMany({ name: { $in: ['Kai', 'Jules'] } });
    await database.collection('slc_messages').deleteMany({
      studentExternalId: { $in: ['10001', '10002'] },
    });

    const ownerReg = await authService.register('priya-msg@test.com', 'password123', 'Priya');
    const otherReg = await authService.register('rupert-msg@test.com', 'password123', 'Rupert');
    if (!ownerReg.success || !otherReg.success || !ownerReg.user?.id || !otherReg.user?.id) {
      throw new Error('register failed');
    }
    const ownerId = ownerReg.user.id;
    const repo = new StudentRepository(database);
    const kai = await repo.create({ userId: ownerId, name: 'Kai', grade: 8, studentId: '10001' });
    const jules = await repo.create({
      userId: ownerId,
      name: 'Jules',
      grade: 10,
      studentId: '10002',
    });
    const kaiId = kai._id?.toString() ?? '';
    const julesId = jules._id?.toString() ?? '';

    await database.collection('slc_messages').insertMany([
      {
        userId: ownerId,
        provider: 'parent-square',
        adapterId: 'parent-square',
        externalId: 'ps-post-kai',
        studentExternalId: '10001',
        deletedAt: null,
        observedAt: new Date('2026-11-20T15:00:00.000Z'),
        record: {
          subject: 'Picture day',
          body: 'Wear your shirt.',
          senderName: 'Office',
          sentAt: '2026-11-20T15:00:00.000Z',
        },
      },
      {
        userId: ownerId,
        provider: 'parent-square',
        adapterId: 'parent-square',
        externalId: 'ps-post-jules',
        studentExternalId: '10002',
        deletedAt: null,
        observedAt: new Date('2026-11-21T15:00:00.000Z'),
        record: {
          subject: 'Band concert',
          body: 'Doors at 6.',
          senderName: 'Office',
          sentAt: '2026-11-21T15:00:00.000Z',
        },
      },
    ]);

    const kaiRes = await request(app)
      .get(`/api/students/${kaiId}/messages`)
      .set('Authorization', `Bearer ${ownerReg.token}`);
    expect(kaiRes.status).toBe(200);
    const kaiSubjects = (kaiRes.body.messages as Array<{ subject: string }>).map((m) => m.subject);
    expect(kaiSubjects).toEqual(['Picture day']);
    expect(kaiSubjects).not.toContain('Band concert');

    const outsider = await request(app)
      .get(`/api/students/${julesId}/messages`)
      .set('Authorization', `Bearer ${otherReg.token}`);
    expect(outsider.status).toBe(404);
  });

  it('shows household staff threads only to an adult who can see every child', async () => {
    await database.collection('users').deleteMany({
      email: { $in: ['priya-hh@test.com', 'noor-hh@test.com'] },
    });
    await database.collection('students').deleteMany({ name: { $in: ['Kai HH', 'Jules HH'] } });
    await database.collection('slc_messages').deleteMany({
      studentExternalId: 'household',
    });

    const ownerReg = await authService.register('priya-hh@test.com', 'password123', 'Priya');
    const oneChildReg = await authService.register('noor-hh@test.com', 'password123', 'Noor');
    if (!ownerReg.success || !oneChildReg.success || !ownerReg.user?.id || !oneChildReg.user?.id) {
      throw new Error('register failed');
    }
    const ownerId = ownerReg.user.id;
    const repo = new StudentRepository(database);
    const kai = await repo.create({
      userId: ownerId,
      name: 'Kai HH',
      grade: 8,
      studentId: '20001',
    });
    await repo.create({ userId: ownerId, name: 'Jules HH', grade: 10, studentId: '20002' });
    const kaiId = kai._id?.toString() ?? '';
    await database.collection('students').updateOne(
      { _id: kai._id },
      {
        $set: {
          sharedWith: [
            {
              userId: oneChildReg.user.id,
              email: 'noor-hh@test.com',
              role: 'parent',
              status: 'accepted',
              invitedAt: new Date(),
              acceptedAt: new Date(),
            },
          ],
        },
      }
    );
    await database.collection('slc_messages').insertOne({
      userId: ownerId,
      provider: 'parent-square',
      adapterId: 'parent-square',
      externalId: 'ps-thread-office',
      studentExternalId: 'household',
      deletedAt: null,
      observedAt: new Date('2026-11-22T15:00:00.000Z'),
      record: {
        subject: 'Office hours',
        body: 'When is the meeting?',
        senderName: 'Counselor',
        sentAt: '2026-11-22T15:00:00.000Z',
      },
    });

    const ownerView = await request(app)
      .get(`/api/students/${kaiId}/messages`)
      .set('Authorization', `Bearer ${ownerReg.token}`);
    expect(ownerView.status).toBe(200);
    expect((ownerView.body.messages as Array<{ subject: string }>).map((m) => m.subject)).toContain(
      'Office hours'
    );

    const oneChildView = await request(app)
      .get(`/api/students/${kaiId}/messages`)
      .set('Authorization', `Bearer ${oneChildReg.token}`);
    expect(oneChildView.status).toBe(200);
    expect(
      (oneChildView.body.messages as Array<{ subject: string }>).map((m) => m.subject)
    ).not.toContain('Office hours');
  });
});
