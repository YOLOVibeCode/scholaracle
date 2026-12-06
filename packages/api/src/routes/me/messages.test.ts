import request from 'supertest';
import express, { type Express } from 'express';
import { MongoClient, type Db } from 'mongodb';
import { AuthService } from '@scholaracle/auth';
import {
  CommunicationLogRepository,
  StudentRepository,
  UserRepository,
  type ICommunicationLogData,
} from '@scholaracle/database';
import type { IMessageDetail, IMessageSummary } from '@scholaracle/contracts';
import { authMiddleware } from '../../middleware/auth';
import { requireParent } from '../../middleware/requireRole';
import { createErrorHandler } from '../../middleware/errorHandler';
import { myMessagesRouter } from './messages';

/**
 * "Messages to you": an owner and a co-parent each see what was sent to them, about the
 * children they can see, and never what was sent to the other.
 */
describe('GET /api/me/messages', () => {
  let client: MongoClient;
  let database: Db;
  let app: Express;
  let logs: CommunicationLogRepository;
  const people = { owner: '', coParent: '', stranger: '' };
  const tokens = { owner: '', coParent: '', stranger: '', student: '' };
  const children = { shared: '', ownerOnly: '' };

  async function register(email: string, name: string): Promise<{ id: string; token: string }> {
    const auth = new AuthService(database);
    const result = await auth.register(email, 'Password123!', name);
    if (!result.success || !result.user || !result.token) throw new Error(`register ${email}`);
    return { id: result.user.id, token: result.token };
  }

  beforeAll(async () => {
    client = new MongoClient(process.env['MONGODB_URI'] ?? 'mongodb://localhost:27017');
    await client.connect();
    database = client.db('scholaracle_test_me_messages');
    await database.dropDatabase();
    logs = new CommunicationLogRepository(database);

    const owner = await register('robin.owner@example.com', 'Robin Quill');
    const coParent = await register('sky.coparent@example.com', 'Sky Quill');
    const stranger = await register('ash.stranger@example.com', 'Ash Fern');
    people.owner = owner.id;
    people.coParent = coParent.id;
    people.stranger = stranger.id;
    tokens.owner = owner.token;
    tokens.coParent = coParent.token;
    tokens.stranger = stranger.token;

    const students = new StudentRepository(database);
    const shared = await students.create({
      userId: owner.id,
      name: 'Pip Quill',
      grade: 6,
      studentId: 'me-messages-pip',
      sharedWith: [
        {
          userId: coParent.id,
          email: 'sky.coparent@example.com',
          role: 'parent',
          status: 'accepted',
          invitedAt: new Date(),
          acceptedAt: new Date(),
        },
      ],
    });
    const ownerOnly = await students.create({
      userId: owner.id,
      name: 'Wren Quill',
      grade: 9,
      studentId: 'me-messages-wren',
    });
    children.shared = shared._id!.toString();
    children.ownerOnly = ownerOnly._id!.toString();

    const users = new UserRepository(database);
    await users.create({
      email: 'pip.login@example.com',
      passwordHash: await UserRepository.hashPassword('Password123!'),
      name: 'Pip',
      role: 'student',
      studentId: children.shared,
    });
    const student = await new AuthService(database).login('pip.login@example.com', 'Password123!');
    tokens.student = student.token ?? '';

    app = express();
    app.use(express.json());
    app.use(
      '/api/me/messages',
      authMiddleware(new AuthService(database)),
      requireParent,
      myMessagesRouter({ database })
    );
    app.use(createErrorHandler());
  });

  afterAll(async () => {
    await database.dropDatabase();
    await client.close();
  });

  beforeEach(async () => {
    await database.collection('communication_logs').deleteMany({});
  });

  function row(overrides: Partial<ICommunicationLogData>): ICommunicationLogData {
    return {
      userId: people.owner,
      channel: 'email',
      type: 'notification',
      subject: 'Pip — Math grade dropped',
      content: "Pip's Math grade dropped from 85% to 72%.\nOpen the dashboard for more.",
      status: 'sent',
      sentAt: new Date(),
      triggeredBy: 'system',
      ...overrides,
    };
  }

  /** The co-parent's copy, the owner's copy and the owner's older rows of the same news. */
  async function seedHousehold(): Promise<Record<string, string>> {
    const ids: Record<string, string> = {};
    const add = async (name: string, data: ICommunicationLogData): Promise<void> => {
      ids[name] = (await logs.create(data))._id!.toString();
    };
    await add(
      'toOwner',
      row({ recipientUserId: people.owner, kind: 'alert', studentIds: [children.shared] })
    );
    await add(
      'toCoParent',
      row({
        userId: people.coParent,
        recipientUserId: people.coParent,
        kind: 'alert',
        studentIds: [children.shared],
        recipientEmail: 'sky.coparent@example.com',
        htmlContent:
          '<p onclick="steal()">Pip dropped</p><script>alert(1)</script><a href="javascript:alert(2)">x</a>',
      })
    );
    await add(
      'textToCoParent',
      row({
        userId: people.coParent,
        recipientUserId: people.coParent,
        channel: 'sms',
        kind: 'text_summary',
        studentIds: [children.shared, children.ownerOnly],
        content: 'Scholarmancy: Your daily summary: 2 new alerts.',
        recipientPhone: '+15125550100',
      })
    );
    await add(
      'legacyOwner',
      row({
        templateName: 'email_digest',
        relatedEntityType: 'student',
        relatedEntityId: children.ownerOnly,
        subject: 'Wren digest',
      })
    );
    // Sent by the owner to somebody else: not a message to the owner.
    await add('ownerInvite', row({ kind: 'invite', subject: 'Join Pip on Scholarmancy' }));
    return ids;
  }

  const list = (
    token: string,
    query = ''
  ): Promise<{ status: number; body: { data: IMessageSummary[]; nextCursor: string | null } }> =>
    request(app).get(`/api/me/messages${query}`).set('Authorization', `Bearer ${token}`);

  it('gives the owner what was sent to the owner, and none of the co-parent’s copies', async () => {
    const ids = await seedHousehold();

    const res = await list(tokens.owner);

    expect(res.status).toBe(200);
    expect(res.body.data.map((m) => m.id).sort()).toEqual(
      [ids['legacyOwner'], ids['toOwner']].sort()
    );
    const legacy = res.body.data.find((m) => m.id === ids['legacyOwner']);
    // An older row's kind comes from its template; its child from the older pair.
    expect(legacy).toMatchObject({
      kind: 'digest',
      students: [{ id: children.ownerOnly, firstName: 'Wren' }],
    });
  });

  it('gives the co-parent their own copies, naming only the children they can see', async () => {
    const ids = await seedHousehold();

    const res = await list(tokens.coParent);

    expect(res.status).toBe(200);
    expect(res.body.data.map((m) => m.id).sort()).toEqual(
      [ids['toCoParent'], ids['textToCoParent']].sort()
    );
    const text = res.body.data.find((m) => m.id === ids['textToCoParent']);
    expect(text).toMatchObject({
      channel: 'sms',
      kind: 'text_summary',
      status: 'sent',
      // Wren is not shared with the co-parent: left out, not named.
      students: [{ id: children.shared, firstName: 'Pip' }],
    });
  });

  it('gives a stranger nothing', async () => {
    await seedHousehold();

    const res = await list(tokens.stranger);

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([]);
    expect(res.body.nextCursor).toBeNull();
  });

  it('lists the first line, never the whole message', async () => {
    await seedHousehold();

    const res = await list(tokens.owner);

    const item = res.body.data[0] as unknown as Record<string, unknown>;
    expect(item['content']).toBeUndefined();
    expect(item['html']).toBeUndefined();
    expect(res.body.data.map((m) => m.preview)).toContain(
      "Pip's Math grade dropped from 85% to 72%."
    );
  });

  it('filters by a child the caller can see, and treats any other child as unknown', async () => {
    const ids = await seedHousehold();

    const aboutPip = await list(tokens.owner, `?studentId=${children.shared}`);
    const notTheirs = await list(tokens.coParent, `?studentId=${children.ownerOnly}`);

    expect(aboutPip.status).toBe(200);
    expect(aboutPip.body.data.map((m) => m.id)).toEqual([ids['toOwner']]);
    expect(notTheirs.status).toBe(404);
  });

  it('filters by channel and kind, and refuses ones that do not exist', async () => {
    const ids = await seedHousehold();

    const texts = await list(tokens.coParent, '?channel=sms');
    const alerts = await list(tokens.coParent, '?kind=alert');
    const badKind = await list(tokens.coParent, '?kind=gossip');
    const badChannel = await list(tokens.coParent, '?channel=fax');

    expect(texts.body.data.map((m) => m.id)).toEqual([ids['textToCoParent']]);
    expect(alerts.body.data.map((m) => m.id)).toEqual([ids['toCoParent']]);
    expect(badKind.status).toBe(400);
    expect(badChannel.status).toBe(400);
  });

  it('pages newest first with a cursor', async () => {
    for (let i = 0; i < 5; i += 1) {
      await logs.create(
        row({
          recipientUserId: people.owner,
          kind: 'alert',
          subject: `alert ${i}`,
          createdAt: new Date(Date.UTC(2026, 10, 1, 12, i)),
        })
      );
    }

    const first = await list(tokens.owner, '?limit=2');
    const second = await list(
      tokens.owner,
      `?limit=2&cursor=${encodeURIComponent(first.body.nextCursor ?? '')}`
    );
    const third = await list(
      tokens.owner,
      `?limit=2&cursor=${encodeURIComponent(second.body.nextCursor ?? '')}`
    );

    expect(first.body.data.map((m) => m.subject)).toEqual(['alert 4', 'alert 3']);
    expect(second.body.data.map((m) => m.subject)).toEqual(['alert 2', 'alert 1']);
    expect(third.body.data.map((m) => m.subject)).toEqual(['alert 0']);
    expect(third.body.nextCursor).toBeNull();
  });

  it('is for parents only, and for signed-in people only', async () => {
    const asStudent = await list(tokens.student);
    const anonymous = await request(app).get('/api/me/messages');

    expect(asStudent.status).toBe(403);
    expect(anonymous.status).toBe(401);
  });

  describe('GET /api/me/messages/:id', () => {
    const open = (
      token: string,
      id: string
    ): Promise<{ status: number; body: { data: IMessageDetail } }> =>
      request(app).get(`/api/me/messages/${id}`).set('Authorization', `Bearer ${token}`);

    it('opens the whole message for the person it was sent to, with its HTML made safe', async () => {
      const ids = await seedHousehold();

      const res = await open(tokens.coParent, ids['toCoParent'] ?? '');

      expect(res.status).toBe(200);
      expect(res.body.data.content).toBe(
        "Pip's Math grade dropped from 85% to 72%.\nOpen the dashboard for more."
      );
      expect(res.body.data.to).toBe('s***@example.com');
      expect(res.body.data.html).toContain('Pip dropped');
      expect(res.body.data.html).not.toMatch(/script|onclick|javascript:/i);
    });

    it('answers 404 for a message sent to somebody else, or that does not exist', async () => {
      const ids = await seedHousehold();

      expect((await open(tokens.owner, ids['toCoParent'] ?? '')).status).toBe(404);
      expect((await open(tokens.coParent, ids['toOwner'] ?? '')).status).toBe(404);
      expect((await open(tokens.owner, ids['ownerInvite'] ?? '')).status).toBe(404);
      expect((await open(tokens.stranger, ids['legacyOwner'] ?? '')).status).toBe(404);
      expect((await open(tokens.owner, 'not-an-id')).status).toBe(404);
    });

    describe('a texted summary', () => {
      const child = (studentId: string, name: string): Record<string, unknown> => ({
        studentId,
        name,
        missingTotal: 3,
        missingNew: 1,
        items: [
          {
            title: 'Lab report',
            course: 'Biology',
            dueAt: '2026-12-02T18:00:00.000Z',
            daysAgo: 2,
            isNew: true,
          },
          { title: 'Cell diagram', course: 'Biology', daysAgo: 14, isNew: false },
        ],
      });
      const summaryRow = (to: string): ICommunicationLogData =>
        row({
          userId: to,
          recipientUserId: to,
          channel: 'sms',
          kind: 'text_summary',
          subject: 'Daily text summary',
          content:
            'Scholarmancy: Pip 3 missing (1 new), Wren 3. scholarmancy.com/s/Ab3xK9pQ2z Reply STOP to opt out.',
          recipientPhone: '+15125550100',
          studentIds: [children.shared, children.ownerOnly],
          summary: {
            generatedAt: '2026-12-04T22:00:00.000Z',
            children: [child(children.shared, 'Pip'), child(children.ownerOnly, 'Wren')] as never,
          },
        });

      it('carries what was missing for each child, new work marked', async () => {
        const id = (await logs.create(summaryRow(people.owner)))._id!.toString();

        const res = await open(tokens.owner, id);

        expect(res.status).toBe(200);
        expect(res.body.data.kind).toBe('text_summary');
        expect(res.body.data.summary?.generatedAt).toBe('2026-12-04T22:00:00.000Z');
        expect(
          res.body.data.summary?.children.map((c) => [
            c.studentId,
            c.name,
            c.missingTotal,
            c.missingNew,
          ])
        ).toEqual([
          [children.shared, 'Pip', 3, 1],
          [children.ownerOnly, 'Wren', 3, 1],
        ]);
        expect(res.body.data.summary?.children[0]?.items).toEqual([
          {
            title: 'Lab report',
            course: 'Biology',
            dueAt: '2026-12-02T18:00:00.000Z',
            daysAgo: 2,
            isNew: true,
          },
          { title: 'Cell diagram', course: 'Biology', daysAgo: 14, isNew: false },
        ]);
      });

      it('leaves out a child the reader can no longer see', async () => {
        // Sent when Wren was still shared with the co-parent.
        const id = (await logs.create(summaryRow(people.coParent)))._id!.toString();

        const res = await open(tokens.coParent, id);

        expect(res.status).toBe(200);
        expect(res.body.data.summary?.children.map((c) => c.studentId)).toEqual([children.shared]);
        expect(JSON.stringify(res.body.data.summary)).not.toContain('Wren');
        expect(res.body.data.students.map((s) => s.firstName)).toEqual(['Pip']);
      });

      it('has no summary for a message that carries none', async () => {
        const ids = await seedHousehold();
        const res = await open(tokens.owner, ids['toOwner'] ?? '');
        expect(res.body.data).not.toHaveProperty('summary');
      });
    });

    it('masks a text’s number', async () => {
      const ids = await seedHousehold();

      const res = await open(tokens.coParent, ids['textToCoParent'] ?? '');

      expect(res.body.data.to).toBe('+1***0100');
      expect(JSON.stringify(res.body)).not.toContain('5125550100');
    });
  });
});
