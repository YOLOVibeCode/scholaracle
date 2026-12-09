import request from 'supertest';
import type { Db } from 'mongodb';
import { AuthService } from '@scholaracle/auth';
import { GradeRiskService } from '@scholaracle/agents';
import { SERVER_AI_CONSENT_PURPOSE, SERVER_AI_CONSENT_TEXT_VERSION } from '@scholaracle/contracts';
import { ServerAiConsentRepository, StudentRepository } from '@scholaracle/database';
import type { Express } from 'express';
import { studentsRouter } from './students';
import { authMiddleware } from '../../middleware/auth';
import { requireParent } from '../../middleware/requireRole';
import { closeTestApp, createTestApp } from '../../test-utils/createTestApp';

/**
 * The AI overview on a child's grades (GET /api/students/:id/grades) sends the child's
 * grades to the model. It runs only when the child's account owner and the person looking
 * both have server AI on. Otherwise there is no overview and the plain risk levels stay.
 */
describe('GET /api/students/:id/grades: the AI overview and server AI consent', () => {
  const OWNER = 'grades-ai-owner@example.com';
  const CO_PARENT = 'grades-ai-coparent@example.com';
  const OVERVIEW = 'AI overview of the grades';
  const ENV_KEYS = ['LITELLM_API_KEY', 'LITELLM_BASE_URL', 'ANTHROPIC_API_KEY', 'AI_API_KEY'];
  const savedEnv = new Map(ENV_KEYS.map((key) => [key, process.env[key]]));

  let app: Express;
  let database: Db;
  let harness: Awaited<ReturnType<typeof createTestApp>>;
  let analyzeSpy: jest.SpyInstance;
  const owner = { id: '', token: '' };
  const coParent = { id: '', token: '' };
  let studentId = '';

  async function signUp(authService: AuthService, email: string, name: string) {
    await database.collection('users').deleteMany({ email });
    const reg = await authService.register(email, 'password123', name);
    if (!reg.success || !reg.user?.id || !reg.token) throw new Error(`Failed to create ${email}`);
    return { id: reg.user.id, token: reg.token };
  }

  async function turnOn(accountId: string): Promise<void> {
    await new ServerAiConsentRepository(database).recordOptIn({
      userId: accountId,
      purpose: SERVER_AI_CONSENT_PURPOSE,
      consentTextVersion: SERVER_AI_CONSENT_TEXT_VERSION,
      source: 'jest',
    });
  }

  async function grades(token: string): Promise<request.Response> {
    const res = await request(app)
      .get(`/api/students/${studentId}/grades`)
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.courseGrades).toHaveLength(1);
    return res;
  }

  beforeAll(async () => {
    harness = await createTestApp({
      configure: ({ app: testApp, database: db }) => {
        database = db;
        app = testApp;
        const authService = new AuthService(db);
        testApp.use(
          '/api/students',
          authMiddleware(authService),
          requireParent,
          studentsRouter({ database: db, baseUrl: 'http://test.example' })
        );
      },
    });
    const authService = new AuthService(database);
    Object.assign(owner, await signUp(authService, OWNER, 'Owner'));
    Object.assign(coParent, await signUp(authService, CO_PARENT, 'Co Parent'));
    await database.collection('subscriptions').deleteMany({ userId: owner.id });
    await database.collection('subscriptions').insertOne({
      userId: owner.id,
      plan: 'family',
      status: 'active',
      currentPeriodStart: new Date(),
      currentPeriodEnd: new Date(Date.now() + 30 * 24 * 60 * 60_000),
      billingCycle: 'monthly',
      createdAt: new Date(),
      updatedAt: new Date(),
      events: [],
    });
    const student = await new StudentRepository(database).create({
      userId: owner.id,
      name: 'Grades AI Child',
      grade: 8,
      studentId: 'grades-ai-child',
      sharedWith: [
        {
          userId: coParent.id,
          email: CO_PARENT,
          role: 'parent',
          status: 'accepted',
          invitedAt: new Date(),
          acceptedAt: new Date(),
        },
      ],
    });
    studentId = student._id?.toString() ?? '';
  });

  beforeEach(async () => {
    for (const key of ENV_KEYS) delete process.env[key];
    process.env['LITELLM_API_KEY'] = 'fake-relay-key';
    await database.collection('consents').deleteMany({ userId: { $in: [owner.id, coParent.id] } });
    await database.collection('ai_usage').deleteMany({ userId: owner.id });
    await database.collection('slc_grade_snapshots').deleteMany({ userId: owner.id });
    await database.collection('slc_courses').deleteMany({ userId: owner.id });
    await database.collection('slc_courses').insertOne({
      userId: owner.id,
      provider: 'test',
      adapterId: 'com.test',
      externalId: 'grades-ai-course',
      deletedAt: null,
      record: { name: 'Chemistry', title: 'Chemistry' },
    });
    await database.collection('slc_grade_snapshots').insertOne({
      userId: owner.id,
      studentId,
      courseExternalId: 'grades-ai-course',
      provider: 'skyward',
      deletedAt: null,
      record: {
        courseExternalId: 'grades-ai-course',
        percentGrade: 72,
        asOfDate: new Date().toISOString().slice(0, 10),
        sourceType: 'sis',
      },
    });
    analyzeSpy = jest.spyOn(GradeRiskService.prototype, 'analyze').mockResolvedValue({
      courseEnhancements: new Map(),
      aiOverview: OVERVIEW,
    });
  });

  afterEach(() => {
    analyzeSpy.mockRestore();
    for (const [key, value] of savedEnv) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  afterAll(async () => {
    if (!harness) return;
    await database.collection('students').deleteMany({ studentId: 'grades-ai-child' });
    await database.collection('slc_grade_snapshots').deleteMany({ userId: owner.id });
    await database.collection('slc_courses').deleteMany({ userId: owner.id });
    await database.collection('subscriptions').deleteMany({ userId: owner.id });
    await database.collection('consents').deleteMany({ userId: { $in: [owner.id, coParent.id] } });
    await database.collection('users').deleteMany({ email: { $in: [OWNER, CO_PARENT] } });
    await closeTestApp(harness);
  });

  it('writes the overview for the owner who has server AI on', async () => {
    await turnOn(owner.id);

    const res = await grades(owner.token);

    expect(analyzeSpy).toHaveBeenCalledTimes(1);
    expect(res.body.aiOverview).toBe(OVERVIEW);
  });

  it('makes no model call for the owner with server AI off, and keeps the plain risk', async () => {
    const res = await grades(owner.token);

    expect(analyzeSpy).not.toHaveBeenCalled();
    expect(res.body.aiOverview).toBeUndefined();
    expect(res.body.courseGrades[0].riskLevel).toEqual(expect.any(String));
    expect(await database.collection('ai_usage').countDocuments({ userId: owner.id })).toBe(0);
  });

  it('writes it for a co-parent when the co-parent and the owner both have it on', async () => {
    await turnOn(owner.id);
    await turnOn(coParent.id);

    const res = await grades(coParent.token);

    expect(analyzeSpy).toHaveBeenCalledTimes(1);
    expect(res.body.aiOverview).toBe(OVERVIEW);
  });

  it('makes no model call for a co-parent when the owner has it off', async () => {
    await turnOn(coParent.id);

    const res = await grades(coParent.token);

    expect(analyzeSpy).not.toHaveBeenCalled();
    expect(res.body.aiOverview).toBeUndefined();
  });

  it('makes no model call for a co-parent who has it off, even when the owner has it on', async () => {
    await turnOn(owner.id);

    const res = await grades(coParent.token);

    expect(analyzeSpy).not.toHaveBeenCalled();
    expect(res.body.aiOverview).toBeUndefined();
  });
});
