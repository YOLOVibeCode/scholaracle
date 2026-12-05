/**
 * A child with Show grades off and ordinary teacher titles that look like grades. Until 2026-12 the
 * grade guard scanned titles, so one "Quiz 11/20" in the missing list failed the child's whole
 * Today (and This week). Titles now render; the record's real grade fields never reach the child.
 */

import request from 'supertest';
import express, { type Express } from 'express';
import { MongoClient, type Db } from 'mongodb';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { AuthService } from '@scholaracle/auth';
import {
  GRADE_FIELD_KEYS,
  assertNoGradeLeak,
  parseTodayView,
  parseWeekView,
  parseWorkPackView,
} from '@scholaracle/contracts';
import { StudentRepository, UserRepository } from '@scholaracle/database';
import { authMiddleware } from '../../middleware/auth';
import { requireStudent } from '../../middleware/requireRole';
import { createErrorHandler } from '../../middleware/errorHandler';
import { StudentProvisioner } from '../../services/provision/StudentProvisioner';
import { studioRouter } from './studio';

/** Wednesday 2 Dec 2026, 10:00 in America/New_York (the default family zone). */
const NOW = new Date('2026-12-02T15:00:00.000Z');

const QUIZ = 'Quiz 11/20';
const REVIEW = '2 point review';
const UNIT3 = 'Unit 3 – 85% mastery check';
const GRADED_QUIZ = 'Quiz 11/13';

/** The graded quiz's real grade: none of these may reach the child with Show grades off. */
const GRADE_VALUES = ['13.5', '67.5', 'D-'];

describe('studio with Show grades off and grade-like teacher titles', () => {
  jest.setTimeout(60_000);
  let app: Express;
  let mongoServer: MongoMemoryServer;
  let client: MongoClient;
  let database: Db;
  let studentToken: string;

  function get(path: string): request.Test {
    return request(app).get(path).set('Authorization', `Bearer ${studentToken}`);
  }

  function expectNoGrade(body: unknown): void {
    const blob = JSON.stringify(body);
    for (const key of GRADE_FIELD_KEYS) expect(blob).not.toContain(`"${key}"`);
    for (const value of GRADE_VALUES) expect(blob).not.toContain(value);
  }

  beforeAll(async () => {
    mongoServer = await MongoMemoryServer.create();
    client = new MongoClient(mongoServer.getUri());
    await client.connect();
    database = client.db('studio-grade-guard');
    const authService = new AuthService(database);

    const parent = await authService.register(
      'parent.example@example.com',
      'Password123!',
      'Parent Example'
    );
    if (!parent.success || parent.user === undefined) throw new Error('parent register failed');
    const ownerUserId = parent.user.id;

    const students = new StudentRepository(database);
    const casey = await students.create({ userId: ownerUserId, name: 'Casey Example', grade: 7 });
    const caseyId = casey._id?.toString() ?? '';
    const invited = await new StudentProvisioner({
      studentRepository: students,
      userRepository: new UserRepository(database),
    }).invite(caseyId, 'casey.example@example.com');
    const login = await authService.login(invited.email, invited.temporaryPassword);
    if (!login.success || login.token === undefined) throw new Error('student login failed');
    studentToken = login.token;
    expect((await students.findById(caseyId))?.studentLogin?.showGrades).toBe(false);

    const base = {
      userId: ownerUserId,
      studentId: caseyId,
      deletedAt: null,
      courseExternalId: 'm78',
    };
    await database.collection('slc_courses').insertOne({
      userId: ownerUserId,
      deletedAt: null,
      externalId: 'm78',
      record: { name: 'Math 7/8' },
    });
    await database.collection('slc_assignments').insertMany([
      {
        ...base,
        externalId: 'quiz-1120',
        record: {
          title: QUIZ,
          status: 'missing',
          dueAt: '2026-11-20T23:59:00.000Z',
          pointsPossible: 20,
        },
      },
      {
        ...base,
        externalId: 'review-2pt',
        record: { title: REVIEW, status: 'missing', dueAt: '2026-11-25T23:59:00.000Z' },
      },
      {
        ...base,
        externalId: 'unit3',
        record: {
          title: UNIT3,
          status: 'assigned',
          dueAt: '2026-12-03T23:00:00.000Z',
          description: '<p>Worth 20 points. Aim for 85% or better on the 11/20 skills.</p>',
        },
      },
      {
        ...base,
        externalId: 'graded-quiz',
        record: {
          title: GRADED_QUIZ,
          status: 'graded',
          dueAt: '2026-11-13T23:59:00.000Z',
          gradedAt: '2026-12-01T12:00:00.000Z',
          pointsEarned: 13.5,
          pointsPossible: 20,
          percentScore: 67.5,
          letterGrade: 'D-',
          rubricScores: [{ criterion: 'Accuracy', score: 2 }],
        },
      },
    ]);

    app = express();
    app.use(express.json());
    app.use(
      '/api/studio',
      authMiddleware(authService),
      requireStudent,
      studioRouter({
        database,
        baseUrl: 'http://test.example',
        jwtSecret: 'test-secret',
        clock: () => NOW,
      })
    );
    app.use(createErrorHandler());
  });

  afterAll(async () => {
    await client.close();
    await mongoServer.stop();
  });

  it('Today renders and lists every missing title; the graded win is named, not scored', async () => {
    const res = await get('/api/studio/today');
    expect(res.status).toBe(200);
    const view = parseTodayView(res.body);
    expect(view.next?.title).toBe(QUIZ);
    expect(view.alsoToday.map((step) => step.title)).toEqual([REVIEW, UNIT3]);
    expect(view.encouragement).toBe(`Nice work on ${GRADED_QUIZ}.`);
    expect(() => assertNoGradeLeak(view, false)).not.toThrow();
    expectNoGrade(res.body);
  });

  it('This week renders: owed, tomorrow, and the graded quiz done', async () => {
    const res = await get('/api/studio/week');
    expect(res.status).toBe(200);
    const view = parseWeekView(res.body);
    expect(view.owed.map((item) => item.title)).toEqual([QUIZ, REVIEW]);
    expect(view.days.flatMap((day) => day.items).map((item) => item.title)).toEqual([UNIT3]);
    expect(view.doneThisWeek.map((done) => done.title)).toEqual([GRADED_QUIZ]);
    expect(() => assertNoGradeLeak(view, false)).not.toThrow();
    expectNoGrade(res.body);
  });

  it('the work pack renders the teacher title and instructions as written', async () => {
    const res = await get('/api/studio/assignments/unit3');
    expect(res.status).toBe(200);
    const view = parseWorkPackView(res.body);
    expect(view.title).toBe(UNIT3);
    expect(view.instructionsText).toContain('Aim for 85% or better on the 11/20 skills.');
    expect(() => assertNoGradeLeak(view, false)).not.toThrow();
  });

  it('the graded work pack shows Graded, never the points, percent, letter or rubric', async () => {
    const res = await get('/api/studio/assignments/graded-quiz');
    expect(res.status).toBe(200);
    const view = parseWorkPackView(res.body);
    expect(view.title).toBe(GRADED_QUIZ);
    expect(view.humanStatus).toBe('Graded');
    expectNoGrade(res.body);
  });
});
