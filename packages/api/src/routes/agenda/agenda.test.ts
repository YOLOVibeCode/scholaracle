import request from 'supertest';
import express, { type Express } from 'express';
import { MongoClient, type Db } from 'mongodb';
import {
  DeliveryRouter,
  GuardedSmsSender,
  NotificationService,
  SMSDelivery,
  resolveModelForRole,
  SmsNotSentError,
  type NoctusoftSmsRelayClient,
} from '@scholaracle/agents';
import { AuthService } from '@scholaracle/auth';
import {
  CommunicationLogRepository,
  ServerAiConsentRepository,
  SlcBindingRepository,
  StudentRepository,
} from '@scholaracle/database';
import { SERVER_AI_CONSENT_PURPOSE, SERVER_AI_CONSENT_TEXT_VERSION } from '@scholaracle/contracts';
import type { ISmsConsentRepository } from '@scholaracle/interfaces';
import { agendaRouter } from './agenda';
import { createErrorHandler } from '../../middleware/errorHandler';
import { logger } from '../../logger';

describe('Agenda API', () => {
  let app: Express;
  let database: Db;
  let mongoClient: MongoClient;
  let authService: AuthService;
  let testToken: string;

  beforeAll(async () => {
    const mongodbUri = process.env['MONGODB_URI'] ?? 'mongodb://localhost:27017';
    const dbName = process.env['MONGODB_DB_NAME'] ?? 'scholaracle_test';

    mongoClient = new MongoClient(mongodbUri);
    await mongoClient.connect();
    database = mongoClient.db(dbName);

    await database.collection('users').deleteMany({ email: 'agenda@test.com' });
    await database.collection('students').deleteMany({ studentId: 'student-ext-1' });
    await database.collection('slc_assignments').deleteMany({});
    await database.collection('slc_event_series').deleteMany({});
    await database.collection('agenda_overrides').deleteMany({});

    authService = new AuthService(database);
    const reg = await authService.register('agenda@test.com', 'password123', 'Agenda User');
    if (!reg.success || !reg.token || !reg.user?.id) {
      throw new Error('Failed to create agenda test user');
    }
    testToken = reg.token;

    // Agenda queries slc_* by student.dataUserId(); assignments without a student never surface.
    const studentRepo = new StudentRepository(database);
    await studentRepo.create({
      userId: reg.user.id,
      name: 'Agenda Student',
      grade: 9,
      studentId: 'student-ext-1',
    });

    app = express();
    app.use(express.json());
    app.use('/api/agenda', agendaRouter({ database }));
    app.use(createErrorHandler());
  });

  afterAll(async () => {
    await mongoClient.close();
  });

  it('returns agenda items for range', async () => {
    const now = new Date();
    const inOneDay = new Date(now.getTime() + 24 * 60 * 60_000).toISOString();
    const userId =
      (await database.collection('users').findOne({ email: 'agenda@test.com' }))?._id?.toString() ??
      'unknown';

    // Insert a course first
    await database.collection('slc_courses').insertOne({
      userId,
      provider: 'fixture',
      adapterId: 'com.scholaracle.fixture',
      externalId: 'course-ext-1',
      studentExternalId: 'student-ext-1',
      institutionExternalId: 'institution-ext-1',
      termExternalId: 'term-ext-fall',
      deletedAt: null,
      record: { name: 'Algebra I' },
    });

    await database.collection('slc_assignments').insertOne({
      userId,
      provider: 'fixture',
      adapterId: 'com.scholaracle.fixture',
      externalId: 'assignment-1',
      studentExternalId: 'student-ext-1',
      institutionExternalId: 'institution-ext-1',
      courseExternalId: 'course-ext-1',
      termExternalId: 'term-ext-fall',
      deletedAt: null,
      record: { title: 'HW', dueAt: inOneDay },
    });

    const from = now.toISOString();
    const to = new Date(now.getTime() + 7 * 24 * 60 * 60_000).toISOString();

    const res = await request(app)
      .get('/api/agenda')
      .query({ from, to })
      .set('Authorization', `Bearer ${testToken}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.items.length).toBeGreaterThan(0);

    // Verify course name is resolved
    const assignment = res.body.data.items.find((item: any) => item.type === 'assignment');
    expect(assignment).toBeDefined();
    expect(assignment.courseName).toBe('Algebra I');
  });

  /**
   * The model's one-line summaries on agenda items.
   *
   * Where the call goes: every other model call in the API and the workers asks
   * `resolveLlmConfig`, where the Noctusoft relay key wins. Until 26 Nov 2026 this route read
   * ANTHROPIC_API_KEY itself, so with that key set it called the vendor directly, and with
   * only the relay key set (every deployed server) the summaries were silently off.
   *
   * Whether it runs: off unless AGENDA_AI_ENABLED=true. The call is made while the page
   * waits, on every agenda load, so it is turned on per environment on purpose.
   *
   * Whose data goes: only with server AI consent. The viewer must have it on, and each
   * item goes only when its child's account owner has it on too.
   */
  describe('AI summaries', () => {
    const ENV_KEYS = [
      'AGENDA_AI_ENABLED',
      'LITELLM_API_KEY',
      'LITELLM_BASE_URL',
      'ANTHROPIC_API_KEY',
      'AI_API_KEY',
    ];
    const savedEnv = new Map(ENV_KEYS.map((key) => [key, process.env[key]]));
    const realFetch = globalThis.fetch;
    const SUMMARY = 'Essay due in two days';
    let userId: string;

    /** Stands in for the relay: answers with a summary for every item id it was sent. */
    function mockModel(): jest.Mock {
      const fetchMock = jest.fn(async (_url: string, init: { body: string }) => {
        const prompt = (JSON.parse(init.body) as { messages: { content: string }[] }).messages
          .map((message) => message.content)
          .join('\n');
        const ids = [...prompt.matchAll(/^id: ([^,]+),/gm)].map((match) => match[1]);
        const items = ids.map((id) => ({ id, importance: 'high', labels: [], aiSummary: SUMMARY }));
        const reply = {
          content: [{ type: 'text', text: JSON.stringify({ items }) }],
          usage: { input_tokens: 1, output_tokens: 1 },
        };
        return new Response(JSON.stringify(reply), { status: 200 });
      });
      globalThis.fetch = fetchMock as unknown as typeof fetch;
      return fetchMock;
    }

    async function getAgenda(): Promise<request.Response> {
      const now = new Date();
      return request(app)
        .get('/api/agenda')
        .query({
          from: now.toISOString(),
          to: new Date(now.getTime() + 7 * 24 * 60 * 60_000).toISOString(),
        })
        .set('Authorization', `Bearer ${testToken}`);
    }

    function summaries(res: request.Response): (string | undefined)[] {
      return (res.body.data.items as { aiSummary?: string }[]).map((item) => item.aiSummary);
    }

    async function turnOnServerAi(accountId: string): Promise<void> {
      await new ServerAiConsentRepository(database).recordOptIn({
        userId: accountId,
        purpose: SERVER_AI_CONSENT_PURPOSE,
        consentTextVersion: SERVER_AI_CONSENT_TEXT_VERSION,
        source: 'jest',
      });
    }

    /** Everything the model was sent, across its calls. */
    function promptsSent(fetchMock: jest.Mock): string {
      return fetchMock.mock.calls.map(([, init]) => (init as { body: string }).body).join('\n');
    }

    beforeAll(async () => {
      const user = await database.collection('users').findOne({ email: 'agenda@test.com' });
      userId = user?._id?.toString() ?? 'unknown';
      await database.collection('slc_assignments').insertOne({
        userId,
        provider: 'fixture',
        adapterId: 'com.scholaracle.fixture',
        externalId: 'assignment-ai-1',
        studentExternalId: 'student-ext-1',
        institutionExternalId: 'institution-ext-1',
        courseExternalId: 'course-ext-1',
        termExternalId: 'term-ext-fall',
        deletedAt: null,
        record: {
          title: 'Essay',
          dueAt: new Date(Date.now() + 2 * 24 * 60 * 60_000).toISOString(),
        },
      });
    });

    beforeEach(async () => {
      for (const key of ENV_KEYS) delete process.env[key];
      // A plan that includes agenda summaries (the free plan has none).
      await database
        .collection('users')
        .updateOne(
          { email: 'agenda@test.com' },
          { $set: { subscription: { plan: 'family', status: 'active' } } }
        );
      await database.collection('ai_usage').deleteMany({ userId });
      // The viewer owns the child here: their own server AI switch is the one that counts.
      await database.collection('consents').deleteMany({ userId });
      await turnOnServerAi(userId);
    });

    afterEach(() => {
      for (const [key, value] of savedEnv) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      globalThis.fetch = realFetch;
    });

    afterAll(async () => {
      await database
        .collection('users')
        .updateOne({ email: 'agenda@test.com' }, { $unset: { subscription: '' } });
      await database.collection('ai_usage').deleteMany({ userId });
      await database.collection('consents').deleteMany({ userId });
    });

    it('asks the relay, with the relay key, even when a direct vendor key is also set', async () => {
      process.env['AGENDA_AI_ENABLED'] = 'true';
      process.env['LITELLM_API_KEY'] = 'fake-relay-key';
      process.env['LITELLM_BASE_URL'] = 'https://relay.test';
      process.env['ANTHROPIC_API_KEY'] = 'fake-vendor-key';
      const fetchMock = mockModel();

      const res = await getAgenda();

      expect(res.status).toBe(200);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0] as [string, { headers: Record<string, string> }];
      expect(url).toBe('https://relay.test/v1/messages');
      expect(init.headers['x-api-key']).toBe('fake-relay-key');
    });

    it('asks the relay when the relay key is the only key, as on every deployed server', async () => {
      process.env['AGENDA_AI_ENABLED'] = 'true';
      process.env['LITELLM_API_KEY'] = 'fake-relay-key';
      const fetchMock = mockModel();

      const res = await getAgenda();

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url] = fetchMock.mock.calls[0] as [string];
      expect(url).toBe('https://ai.noctusoft.com/v1/messages');
      expect(summaries(res)).toContain(SUMMARY);
    });

    it('uses the small model set for the job, not the client default', async () => {
      process.env['AGENDA_AI_ENABLED'] = 'true';
      process.env['LITELLM_API_KEY'] = 'fake-relay-key';
      const fetchMock = mockModel();

      await getAgenda();

      const [, init] = fetchMock.mock.calls[0] as [string, { body: string }];
      expect((JSON.parse(init.body) as { model: string }).model).toBe(
        resolveModelForRole('triage')
      );
    });

    it('counts one use against the plan for each call it makes', async () => {
      process.env['AGENDA_AI_ENABLED'] = 'true';
      process.env['LITELLM_API_KEY'] = 'fake-relay-key';
      mockModel();

      await getAgenda();

      expect(await database.collection('ai_usage').countDocuments({ userId })).toBe(1);
    });

    it('stays off until it is switched on, with the relay key set (how it runs today)', async () => {
      process.env['LITELLM_API_KEY'] = 'fake-relay-key';
      process.env['ANTHROPIC_API_KEY'] = 'fake-vendor-key';
      const fetchMock = mockModel();

      const res = await getAgenda();

      expect(res.status).toBe(200);
      expect(res.body.data.items.length).toBeGreaterThan(0);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(summaries(res).filter(Boolean)).toEqual([]);
      expect(await database.collection('ai_usage').countDocuments({ userId })).toBe(0);
    });

    it.each(['false', '0', '', 'on-ish'])('stays off when the switch is %p', async (value) => {
      process.env['AGENDA_AI_ENABLED'] = value;
      process.env['LITELLM_API_KEY'] = 'fake-relay-key';
      const fetchMock = mockModel();

      await getAgenda();

      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('makes no model call when it is switched on but no key is set', async () => {
      process.env['AGENDA_AI_ENABLED'] = 'true';
      const fetchMock = mockModel();

      const res = await getAgenda();

      expect(res.status).toBe(200);
      expect(res.body.data.items.length).toBeGreaterThan(0);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('makes no model call on a plan without agenda summaries', async () => {
      process.env['AGENDA_AI_ENABLED'] = 'true';
      process.env['LITELLM_API_KEY'] = 'fake-relay-key';
      await database
        .collection('users')
        .updateOne({ email: 'agenda@test.com' }, { $unset: { subscription: '' } });
      const fetchMock = mockModel();

      const res = await getAgenda();

      expect(res.status).toBe(200);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('makes no model call when the viewer has server AI off', async () => {
      process.env['AGENDA_AI_ENABLED'] = 'true';
      process.env['LITELLM_API_KEY'] = 'fake-relay-key';
      await new ServerAiConsentRepository(database).recordRevoke(userId, SERVER_AI_CONSENT_PURPOSE);
      const fetchMock = mockModel();

      const res = await getAgenda();

      expect(res.status).toBe(200);
      expect(res.body.data.items.length).toBeGreaterThan(0);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(summaries(res).filter(Boolean)).toEqual([]);
      expect(await database.collection('ai_usage').countDocuments({ userId })).toBe(0);
    });

    it('makes no model call when the viewer never turned server AI on', async () => {
      process.env['AGENDA_AI_ENABLED'] = 'true';
      process.env['LITELLM_API_KEY'] = 'fake-relay-key';
      await database.collection('consents').deleteMany({ userId });
      const fetchMock = mockModel();

      await getAgenda();

      expect(fetchMock).not.toHaveBeenCalled();
    });

    /**
     * The viewer's own child and a child another owner shares with them, on one agenda.
     */
    describe('with a child shared by another owner', () => {
      const OTHER_OWNER = 'agenda-ai-other-owner@test.com';
      const SHARED_TITLE = 'Shared child science fair';
      let otherOwnerId = '';

      beforeAll(async () => {
        await database.collection('users').deleteMany({ email: OTHER_OWNER });
        const reg = await authService.register(OTHER_OWNER, 'password123', 'Other Owner');
        if (!reg.success || !reg.user?.id) throw new Error('Failed to create other owner');
        otherOwnerId = reg.user.id;
        await database.collection('students').deleteMany({ studentId: 'agenda-ai-shared' });
        await new StudentRepository(database).create({
          userId: otherOwnerId,
          name: 'Shared Child',
          grade: 6,
          studentId: 'agenda-ai-shared',
          sharedWith: [
            {
              userId,
              email: 'agenda@test.com',
              role: 'parent',
              status: 'accepted',
              invitedAt: new Date(),
              acceptedAt: new Date(),
            },
          ],
        });
      });

      beforeEach(async () => {
        await database.collection('consents').deleteMany({ userId: otherOwnerId });
        await database.collection('slc_assignments').deleteMany({ userId: otherOwnerId });
        await database.collection('slc_assignments').insertOne({
          userId: otherOwnerId,
          provider: 'fixture',
          adapterId: 'com.scholaracle.fixture',
          externalId: 'agenda-ai-shared-1',
          studentExternalId: 'agenda-ai-shared',
          deletedAt: null,
          record: {
            title: SHARED_TITLE,
            dueAt: new Date(Date.now() + 2 * 24 * 60 * 60_000).toISOString(),
          },
        });
      });

      afterAll(async () => {
        await database.collection('students').deleteMany({ studentId: 'agenda-ai-shared' });
        await database.collection('slc_assignments').deleteMany({ userId: otherOwnerId });
        await database.collection('consents').deleteMany({ userId: otherOwnerId });
        await database.collection('users').deleteMany({ email: OTHER_OWNER });
      });

      function itemTitled(res: request.Response, title: string): { aiSummary?: string } {
        const found = (res.body.data.items as { title: string; aiSummary?: string }[]).find(
          (item) => item.title === title
        );
        if (!found) throw new Error(`No agenda item titled ${title}`);
        return found;
      }

      it("sends only the viewer's own child when the other owner has server AI off", async () => {
        process.env['AGENDA_AI_ENABLED'] = 'true';
        process.env['LITELLM_API_KEY'] = 'fake-relay-key';
        const fetchMock = mockModel();

        const res = await getAgenda();

        expect(res.status).toBe(200);
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(promptsSent(fetchMock)).toContain('Essay');
        expect(promptsSent(fetchMock)).not.toContain(SHARED_TITLE);
        expect(promptsSent(fetchMock)).not.toContain('Shared Child');
        expect(itemTitled(res, 'Essay').aiSummary).toBe(SUMMARY);
        const shared = itemTitled(res, SHARED_TITLE);
        expect(shared.aiSummary).toBeUndefined();
      });

      it('sends the shared child too once its owner turns server AI on', async () => {
        process.env['AGENDA_AI_ENABLED'] = 'true';
        process.env['LITELLM_API_KEY'] = 'fake-relay-key';
        await turnOnServerAi(otherOwnerId);
        const fetchMock = mockModel();

        const res = await getAgenda();

        expect(promptsSent(fetchMock)).toContain(SHARED_TITLE);
        expect(itemTitled(res, SHARED_TITLE).aiSummary).toBe(SUMMARY);
      });

      it("sends nothing when the viewer has it off, whatever the other owner's switch", async () => {
        process.env['AGENDA_AI_ENABLED'] = 'true';
        process.env['LITELLM_API_KEY'] = 'fake-relay-key';
        await turnOnServerAi(otherOwnerId);
        await database.collection('consents').deleteMany({ userId });
        const fetchMock = mockModel();

        const res = await getAgenda();

        expect(fetchMock).not.toHaveBeenCalled();
        expect(itemTitled(res, SHARED_TITLE).aiSummary).toBeUndefined();
      });
    });

    it('still returns the agenda when the relay fails', async () => {
      process.env['AGENDA_AI_ENABLED'] = 'true';
      process.env['LITELLM_API_KEY'] = 'fake-relay-key';
      const fetchMock = jest.fn(async () => new Response('upstream down', { status: 502 }));
      globalThis.fetch = fetchMock as unknown as typeof fetch;

      const res = await getAgenda();

      expect(res.status).toBe(200);
      expect(res.body.data.items.length).toBeGreaterThan(0);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(summaries(res).filter(Boolean)).toEqual([]);
    });
  });

  it('returns 400 when from/to params missing', async () => {
    const res = await request(app).get('/api/agenda').set('Authorization', `Bearer ${testToken}`);

    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
    expect(res.body.error).toBe('Missing from/to ISO timestamps');
    expect(res.body.code).toBe('VALIDATION_ERROR');
  });

  it('returns empty items when no assignments exist', async () => {
    // Use a date range far in the past where no data exists
    const from = new Date('2000-01-01T00:00:00.000Z').toISOString();
    const to = new Date('2000-01-02T00:00:00.000Z').toISOString();

    const res = await request(app)
      .get('/api/agenda')
      .query({ from, to })
      .set('Authorization', `Bearer ${testToken}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.items).toEqual([]);
  });

  it('includes event series occurrences in agenda', async () => {
    const userId =
      (await database.collection('users').findOne({ email: 'agenda@test.com' }))?._id?.toString() ??
      'unknown';

    const now = new Date();
    const startsAt = new Date(now.getTime() + 24 * 60 * 60_000);
    const endsAt = new Date(startsAt.getTime() + 30 * 60_000);

    await database.collection('slc_event_series').insertOne({
      userId,
      provider: 'fixture',
      adapterId: 'com.scholaracle.fixture',
      externalId: 'series-1',
      studentExternalId: 'student-ext-1',
      institutionExternalId: 'institution-ext-1',
      deletedAt: null,
      record: {
        title: 'Weekly Quiz',
        category: 'quiz',
        timezone: 'America/Los_Angeles',
        startsAt: startsAt.toISOString(),
        endsAt: endsAt.toISOString(),
        recurrence: { rrule: 'FREQ=WEEKLY;COUNT=4', count: 4 },
      },
    });

    const from = now.toISOString();
    const to = new Date(now.getTime() + 30 * 24 * 60 * 60_000).toISOString();

    const res = await request(app)
      .get('/api/agenda')
      .query({ from, to })
      .set('Authorization', `Bearer ${testToken}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);

    const eventOccurrences = res.body.data.items.filter(
      (item: any) => item.type === 'event_occurrence'
    );
    expect(eventOccurrences.length).toBeGreaterThan(0);
    expect(eventOccurrences[0].title).toBe('Weekly Quiz');
  });

  it('snoozes an agenda item', async () => {
    const futureDate = new Date(Date.now() + 7 * 24 * 60 * 60_000).toISOString();

    const res = await request(app)
      .post('/api/agenda/snooze')
      .set('Authorization', `Bearer ${testToken}`)
      .send({
        itemType: 'assignment',
        itemKey: 'test-key',
        snoozedUntil: futureDate,
      });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.snoozedUntil).toBeDefined();
  });

  it('returns 400 when snooze fields missing', async () => {
    const res = await request(app)
      .post('/api/agenda/snooze')
      .set('Authorization', `Bearer ${testToken}`)
      .send({});

    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
    expect(res.body.error).toBe('Missing itemType/itemKey/snoozedUntil');
  });

  it('filters out snoozed assignments', async () => {
    const userId =
      (await database.collection('users').findOne({ email: 'agenda@test.com' }))?._id?.toString() ??
      'unknown';

    const now = new Date();
    const dueAt = new Date(now.getTime() + 2 * 24 * 60 * 60_000).toISOString();
    const from = now.toISOString();
    const to = new Date(now.getTime() + 7 * 24 * 60 * 60_000).toISOString();

    // Insert an assignment due within the query window
    await database.collection('slc_assignments').insertOne({
      userId,
      provider: 'fixture',
      adapterId: 'com.scholaracle.fixture',
      externalId: 'assignment-snooze-test',
      studentExternalId: 'student-ext-1',
      institutionExternalId: 'institution-ext-1',
      courseExternalId: 'course-ext-1',
      termExternalId: 'term-ext-fall',
      deletedAt: null,
      record: { title: 'Snoozeable HW', dueAt },
    });

    // Verify it appears in the agenda
    const resBefore = await request(app)
      .get('/api/agenda')
      .query({ from, to })
      .set('Authorization', `Bearer ${testToken}`);

    expect(resBefore.status).toBe(200);
    const beforeItems = resBefore.body.data.items.filter(
      (item: any) => item.title === 'Snoozeable HW'
    );
    expect(beforeItems.length).toBe(1);

    // Compute the item key (base64url of userId|provider|adapterId|externalId|dueAt)
    const itemKey = Buffer.from(
      `${userId}|fixture|com.scholaracle.fixture|assignment-snooze-test|${dueAt}`
    ).toString('base64url');

    // Snooze the assignment
    const snoozeRes = await request(app)
      .post('/api/agenda/snooze')
      .set('Authorization', `Bearer ${testToken}`)
      .send({
        itemType: 'assignment',
        itemKey,
        snoozedUntil: new Date(Date.now() + 7 * 24 * 60 * 60_000).toISOString(),
      });

    expect(snoozeRes.status).toBe(200);
    expect(snoozeRes.body.success).toBe(true);

    // GET /api/agenda again - the snoozed item should be filtered out
    const resAfter = await request(app)
      .get('/api/agenda')
      .query({ from, to })
      .set('Authorization', `Bearer ${testToken}`);

    expect(resAfter.status).toBe(200);
    const afterItems = resAfter.body.data.items.filter(
      (item: any) => item.title === 'Snoozeable HW'
    );
    expect(afterItems.length).toBe(0);
  });

  it('does not include aiSummary for a free-plan user (no subscription)', async () => {
    const userId =
      (await database.collection('users').findOne({ email: 'agenda@test.com' }))?._id?.toString() ??
      'unknown';

    // Ensure user has no subscription (defaults to free plan — 0 AI agenda uses)
    await database.collection('subscriptions').deleteMany({ userId });
    await database
      .collection('users')
      .updateOne(
        { _id: new (await import('mongodb')).ObjectId(userId) },
        { $unset: { subscription: '' } }
      );

    const now = new Date();
    const dueAt = new Date(now.getTime() + 2 * 24 * 60 * 60_000).toISOString();
    await database.collection('slc_assignments').insertOne({
      userId,
      provider: 'fixture',
      adapterId: 'com.scholaracle.fixture',
      externalId: 'assignment-ai-test',
      studentExternalId: 'student-ext-1',
      institutionExternalId: 'institution-ext-1',
      courseExternalId: 'course-ext-1',
      termExternalId: 'term-ext-fall',
      deletedAt: null,
      record: { title: 'AI-Free HW', dueAt },
    });

    const from = now.toISOString();
    const to = new Date(now.getTime() + 7 * 24 * 60 * 60_000).toISOString();

    const res = await request(app)
      .get('/api/agenda')
      .query({ from, to })
      .set('Authorization', `Bearer ${testToken}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);

    const aiItem = res.body.data.items.find((i: any) => i.title === 'AI-Free HW');
    expect(aiItem).toBeDefined();
    expect(aiItem.aiSummary).toBeUndefined();
  });

  it('returns 503 when reminder service not configured', async () => {
    const res = await request(app)
      .post('/api/agenda/remind')
      .set('Authorization', `Bearer ${testToken}`)
      .send({ itemId: 'item-1', channel: 'email' });

    expect(res.status).toBe(503);
    expect(res.body.success).toBe(false);
    expect(res.body.error).toContain('Reminder service');
  });

  it('passes the reminder as structured data so SMS can use its short template', async () => {
    const sendReminder = jest.fn().mockResolvedValue({ success: true, messageId: 'm1' });
    const remindApp = express();
    remindApp.use(express.json());
    remindApp.use(
      '/api/agenda',
      agendaRouter({
        database,
        notificationService: { sendReminder } as unknown as Parameters<
          typeof agendaRouter
        >[0]['notificationService'],
      })
    );
    remindApp.use(createErrorHandler());
    await database.collection('communication_logs').deleteMany({ relatedEntityId: 'item-sms-1' });

    const res = await request(remindApp)
      .post('/api/agenda/remind')
      .set('Authorization', `Bearer ${testToken}`)
      .send({
        itemId: 'item-sms-1',
        channel: 'email',
        title: 'Field trip form',
        studentName: 'Emma',
        timeAt: '2026-10-14T17:00:00.000Z',
      });

    expect(res.status).toBe(200);
    const account = await database.collection('users').findOne({ email: 'agenda@test.com' });
    expect(sendReminder).toHaveBeenCalledWith(
      'agenda@test.com',
      'email',
      'Scholarmancy: Field trip form',
      expect.any(String),
      {
        triggerData: expect.objectContaining({
          title: 'Field trip form',
          studentName: 'Emma',
          timeAt: '2026-10-14T17:00:00.000Z',
        }),
        // The reminder goes to an address; what is logged about it belongs to the account.
        recipientUserId: account?._id.toString(),
        // And it is kept as a reminder about this item.
        relatedEntityType: 'agenda_item',
        relatedEntityId: 'item-sms-1',
      }
    );
    // An email keeps its row here: one, for the account, as a reminder, with the address masked.
    const rows = await database
      .collection('communication_logs')
      .find({ relatedEntityId: 'item-sms-1' })
      .toArray();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      userId: account?._id.toString(),
      recipientUserId: account?._id.toString(),
      kind: 'reminder',
      channel: 'email',
      status: 'sent',
      recipientEmail: 'a***@test.com',
    });
  });

  describe('a text reminder through the real text gate', () => {
    const PHONE = '+15125550100';
    let relaySend: jest.Mock;

    function realTextApp(consented: boolean): Express {
      relaySend = jest.fn().mockResolvedValue({ messageSid: 'SMagenda', captured: false });
      const gate = new GuardedSmsSender(
        { send: relaySend } as unknown as NoctusoftSmsRelayClient,
        {
          hasActiveConsent: jest.fn().mockResolvedValue(consented),
          recordOptOut: jest.fn(),
        } as unknown as ISmsConsentRepository,
        new CommunicationLogRepository(database)
      );
      const service = new NotificationService([], new DeliveryRouter([new SMSDelivery(gate)]));
      const remindApp = express();
      remindApp.use(express.json());
      remindApp.use('/api/agenda', agendaRouter({ database, notificationService: service }));
      remindApp.use(createErrorHandler());
      return remindApp;
    }

    const remind = (remindApp: Express, itemId: string): Promise<{ status: number }> =>
      request(remindApp)
        .post('/api/agenda/remind')
        .set('Authorization', `Bearer ${testToken}`)
        .send({ itemId, channel: 'sms', title: 'Permission slip' });

    beforeAll(async () => {
      await database
        .collection('users')
        .updateOne({ email: 'agenda@test.com' }, { $set: { phone: PHONE } });
    });

    beforeEach(async () => {
      await database
        .collection('communication_logs')
        .deleteMany({ relatedEntityId: /^item-gate-/ });
    });

    it('keeps one row for a text that went out, masked, for the account, as a reminder', async () => {
      const account = await database.collection('users').findOne({ email: 'agenda@test.com' });

      const res = await remind(realTextApp(true), 'item-gate-sent');

      expect(res.status).toBe(200);
      expect(relaySend).toHaveBeenCalledTimes(1);
      const rows = await database
        .collection('communication_logs')
        .find({ relatedEntityId: 'item-gate-sent' })
        .toArray();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        userId: account?._id.toString(),
        recipientUserId: account?._id.toString(),
        kind: 'reminder',
        channel: 'sms',
        status: 'sent',
        providerId: 'SMagenda',
        relatedEntityType: 'agenda_item',
        recipientPhone: '+1***0100',
      });
      expect(JSON.stringify(rows)).not.toContain('5125550100');
    });

    it('keeps one failed row for a text the gate refused, and the hourly limit still holds', async () => {
      const refused = await remind(realTextApp(false), 'item-gate-refused');
      expect(refused.status).toBe(409);
      const rows = await database
        .collection('communication_logs')
        .find({ relatedEntityId: 'item-gate-refused' })
        .toArray();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ status: 'failed', failureReason: 'no_consent' });

      // A refused text does not count; one that went out does.
      const textingApp = realTextApp(true);
      expect((await remind(textingApp, 'item-gate-refused')).status).toBe(200);
      expect((await remind(textingApp, 'item-gate-refused')).status).toBe(429);
      expect(
        await database
          .collection('communication_logs')
          .countDocuments({ relatedEntityId: 'item-gate-refused' })
      ).toBe(2);
    });
  });

  describe('a reminder that did not go out', () => {
    const PHONE = '+15125550100';

    function remindAppWith(sendReminder: jest.Mock, db: Db = database): Express {
      const remindApp = express();
      remindApp.use(express.json());
      remindApp.use(
        '/api/agenda',
        agendaRouter({
          database: db,
          notificationService: { sendReminder } as unknown as Parameters<
            typeof agendaRouter
          >[0]['notificationService'],
        })
      );
      remindApp.use(createErrorHandler());
      return remindApp;
    }

    function remindAppThatAnswers(result: Record<string, unknown>): {
      remindApp: Express;
      sendReminder: jest.Mock;
    } {
      const sendReminder = jest.fn().mockResolvedValue(result);
      return { remindApp: remindAppWith(sendReminder), sendReminder };
    }

    const remindByText = (
      remindApp: Express,
      itemId: string
    ): Promise<{ status: number; body: { success?: boolean; error?: string } }> =>
      request(remindApp)
        .post('/api/agenda/remind')
        .set('Authorization', `Bearer ${testToken}`)
        .send({ itemId, channel: 'sms', title: 'Field trip form' });

    beforeAll(async () => {
      await database
        .collection('users')
        .updateOne({ email: 'agenda@test.com' }, { $set: { phone: PHONE } });
    });

    beforeEach(async () => {
      await database
        .collection('communication_logs')
        .deleteMany({ relatedEntityType: 'agenda_item', relatedEntityId: /^item-unsent-/ });
    });

    it.each([
      ['no_consent', 409, 'Texts are not turned on for your number'],
      ['opted_out', 409, 'opted out of texts'],
      ['invalid_phone', 409, 'not a number we can text'],
      // Twilio's word for it: the number is not a mobile.
      ['relay_21614', 409, 'not a number we can text'],
      ['rate_limited', 429, 'Too many texts'],
      ['relay_http_403', 503, 'could not be sent'],
      ['No delivery service found for channel: sms', 503, 'could not be sent'],
    ])('says so instead of "sent" (%s)', async (reason, status, words) => {
      const { remindApp } = remindAppThatAnswers({ success: false, channel: 'sms', error: reason });

      const res = await remindByText(remindApp, `item-unsent-${status}`);

      expect(res.status).toBe(status);
      expect(res.body.success).toBe(false);
      expect(res.body.error).toContain(words);
      // What the person reads names no number and no code.
      expect(res.body.error).not.toContain('5125550100');
      expect(res.body.error).not.toContain(reason);
    });

    it('is kept in the history as failed, with the reason as a code', async () => {
      const { remindApp } = remindAppThatAnswers({
        success: false,
        channel: 'sms',
        error: 'no_consent',
      });

      await remindByText(remindApp, 'item-unsent-history');

      const rows = await database
        .collection('communication_logs')
        .find({ relatedEntityId: 'item-unsent-history' })
        .toArray();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        channel: 'sms',
        status: 'failed',
        failureReason: 'no_consent',
      });
      expect(rows[0]?.['sentAt']).toBeUndefined();
    });

    it('can be tried again at once: only a reminder that went out counts toward one an hour', async () => {
      const refused = remindAppThatAnswers({ success: false, channel: 'sms', error: 'no_consent' });
      const first = await remindByText(refused.remindApp, 'item-unsent-retry');
      expect(first.status).toBe(409);

      const accepted = remindAppThatAnswers({ success: true, channel: 'sms', messageId: 'SM1' });
      const second = await remindByText(accepted.remindApp, 'item-unsent-retry');
      expect(second.status).toBe(200);
      // The answer gives the moment the history row was written with.
      const sentRow = await database
        .collection('communication_logs')
        .findOne({ relatedEntityId: 'item-unsent-retry', status: 'sent' });
      expect(second.body).toEqual({
        success: true,
        data: { sentAt: (sentRow?.['sentAt'] as Date).toISOString(), channel: 'sms' },
      });

      // The one that went out does count.
      const third = await remindByText(accepted.remindApp, 'item-unsent-retry');
      expect(third.status).toBe(429);
      expect(accepted.sendReminder).toHaveBeenCalledTimes(1);
    });

    it.each([
      [
        'the relay could not be reached',
        new SmsNotSentError('relay_unreachable', 'unavailable'),
        'relay_unreachable',
      ],
      [
        'the delivery broke in a way nobody expected',
        new Error('SendGrid returned status 503'),
        'SendGrid returned status 503',
      ],
      ['something that is not an error was thrown', 'boom', 'unknown_error'],
    ])('says it could not be sent, in plain words, when %s', async (_what, thrown, reasonKept) => {
      const sendReminder = jest.fn().mockRejectedValue(thrown);
      const remindApp = remindAppWith(sendReminder);

      const res = await remindByText(remindApp, 'item-unsent-thrown');

      expect(res.status).toBe(503);
      expect(res.body).toEqual({
        success: false,
        error: 'The reminder could not be sent. Try again later.',
      });
      const rows = await database
        .collection('communication_logs')
        .find({ relatedEntityId: 'item-unsent-thrown' })
        .toArray();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ status: 'failed', failureReason: reasonKept });
      expect(rows[0]?.['sentAt']).toBeUndefined();
    });

    it('still says "sent" when the reminder went out and only its history row could not be written', async () => {
      const warn = jest.spyOn(logger, 'warn').mockImplementation(() => undefined);
      const sendReminder = jest.fn().mockResolvedValue({ success: true, messageId: 'SM1' });
      const historyDown = new Proxy(database, {
        get(target, property, receiver): unknown {
          if (property !== 'collection') return Reflect.get(target, property, receiver);
          return (name: string): unknown => {
            const collection = target.collection(name);
            if (name !== 'communication_logs') return collection;
            return new Proxy(collection, {
              get(inner, key, innerReceiver): unknown {
                if (key === 'insertOne') {
                  return (): Promise<never> =>
                    Promise.reject(new Error(`cannot write the row for ${PHONE}`));
                }
                const value: unknown = Reflect.get(inner, key, innerReceiver);
                return typeof value === 'function'
                  ? (value as (...args: unknown[]) => unknown).bind(inner)
                  : value;
              },
            });
          };
        },
      });

      try {
        const res = await remindByText(
          remindAppWith(sendReminder, historyDown),
          'item-unsent-history-down'
        );

        expect(res.status).toBe(200);
        expect(res.body.success).toBe(true);
        expect(sendReminder).toHaveBeenCalledTimes(1);
        expect(warn).toHaveBeenCalledWith(
          { error: 'Error', channel: 'sms', sent: true },
          'reminder history row could not be written'
        );
        expect(JSON.stringify(warn.mock.calls)).not.toContain('5125550100');
      } finally {
        warn.mockRestore();
      }
    });
  });

  /**
   * The agenda feeds the agenda page and the dashboard's upcoming deadlines. An adult shared on
   * one child gets that child's work and nothing of a sibling's; an adult who sees every child
   * keeps everything the account holds, school-wide events included.
   */
  describe('who sees which child', () => {
    const OWNER = 'agenda-owner@test.com';
    const ONE_CHILD = 'agenda-one-child@test.com';
    const BOTH = 'agenda-both-children@test.com';
    const EVERYTHING = [
      'Leo away game',
      'Leo lab report',
      'Maya essay',
      'Maya linked worksheet',
      'Maya quiz from her second portal',
      'No school',
    ];
    let ownerId = '';
    let mayaId = '';
    const tokens = { owner: '', oneChild: '', both: '' };

    async function signUp(email: string, name: string): Promise<{ id: string; token: string }> {
      await database.collection('users').deleteMany({ email });
      const reg = await authService.register(email, 'password123', name);
      if (!reg.success || !reg.token || !reg.user?.id) {
        throw new Error(`Failed to create ${email}`);
      }
      return { id: reg.user.id, token: reg.token };
    }

    function accepted(userId: string, email: string) {
      return {
        userId,
        email,
        role: 'parent' as const,
        status: 'accepted' as const,
        invitedAt: new Date(),
        acceptedAt: new Date(),
      };
    }

    beforeAll(async () => {
      const owner = await signUp(OWNER, 'Dana');
      const oneChild = await signUp(ONE_CHILD, 'Sam');
      const both = await signUp(BOTH, 'Kim');
      ownerId = owner.id;
      tokens.owner = owner.token;
      tokens.oneChild = oneChild.token;
      tokens.both = both.token;

      const students = new StudentRepository(database);
      await database
        .collection('students')
        .deleteMany({ studentId: { $in: ['skyward:agenda-maya', 'agenda-leo'] } });
      const maya = await students.create({
        userId: owner.id,
        name: 'Maya',
        grade: 7,
        studentId: 'skyward:agenda-maya',
        sharedWith: [accepted(oneChild.id, ONE_CHILD), accepted(both.id, BOTH)],
      });
      await students.create({
        userId: owner.id,
        name: 'Leo',
        grade: 9,
        studentId: 'agenda-leo',
        sharedWith: [accepted(both.id, BOTH)],
      });
      mayaId = maya._id?.toString() ?? '';
      await new SlcBindingRepository(database).upsert({
        userId: owner.id,
        portalAccountId: 'agenda-portal-2',
        studentId: mayaId,
        sourceId: 'agenda-source-2',
        studentExternalId: 'agenda-maya-portal-2',
      });
    });

    /** Written in each test, beside the read: other test files clear these collections. */
    async function seedHousehold(): Promise<void> {
      await database.collection('slc_assignments').deleteMany({ userId: ownerId });
      await database.collection('slc_event_series').deleteMany({ userId: ownerId });
      const dueAt = new Date(Date.now() + 24 * 60 * 60_000).toISOString();
      const startsAt = new Date(Date.now() + 2 * 24 * 60 * 60_000).toISOString();
      const base = {
        userId: ownerId,
        provider: 'fixture',
        adapterId: 'com.scholaracle.fixture',
        deletedAt: null,
      };
      await database.collection('slc_assignments').insertMany([
        {
          ...base,
          externalId: 'maya-essay',
          studentExternalId: 'agenda-maya',
          record: { title: 'Maya essay', dueAt },
        },
        {
          ...base,
          externalId: 'maya-linked',
          studentId: mayaId,
          studentExternalId: 'agenda-maya-before-linking',
          record: { title: 'Maya linked worksheet', dueAt },
        },
        {
          ...base,
          externalId: 'maya-quiz',
          studentExternalId: 'agenda-maya-portal-2',
          record: { title: 'Maya quiz from her second portal', dueAt },
        },
        {
          ...base,
          externalId: 'leo-lab',
          studentExternalId: 'agenda-leo',
          record: { title: 'Leo lab report', dueAt },
        },
      ]);
      await database.collection('slc_event_series').insertMany([
        {
          ...base,
          externalId: 'leo-game',
          studentExternalId: 'agenda-leo',
          record: { title: 'Leo away game', startsAt, recurrence: { rrule: 'FREQ=DAILY;COUNT=1' } },
        },
        {
          ...base,
          externalId: 'school-day-off',
          studentExternalId: null,
          record: { title: 'No school', startsAt, recurrence: { rrule: 'FREQ=DAILY;COUNT=1' } },
        },
      ]);
    }

    async function agendaTitles(token: string): Promise<string[]> {
      const from = new Date().toISOString();
      const to = new Date(Date.now() + 7 * 24 * 60 * 60_000).toISOString();
      const res = await request(app)
        .get('/api/agenda')
        .query({ from, to })
        .set('Authorization', `Bearer ${token}`);
      expect(res.status).toBe(200);
      return (res.body.data.items as { title: string }[]).map((item) => item.title).sort();
    }

    it("gives an adult shared on one child that child's work, by any of the child's ids, and nothing else", async () => {
      await seedHousehold();

      expect(await agendaTitles(tokens.oneChild)).toEqual([
        'Maya essay',
        'Maya linked worksheet',
        'Maya quiz from her second portal',
      ]);
    });

    it('gives the owner everything the account holds', async () => {
      await seedHousehold();

      expect(await agendaTitles(tokens.owner)).toEqual(EVERYTHING);
    });

    it('gives an adult shared on every child what the owner gets', async () => {
      await seedHousehold();

      expect(await agendaTitles(tokens.both)).toEqual(EVERYTHING);
    });
  });
});
