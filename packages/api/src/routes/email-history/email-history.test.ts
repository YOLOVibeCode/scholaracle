import request from 'supertest';
import express, { type Express } from 'express';
import { MongoClient, type Db } from 'mongodb';
import { AuthService } from '@scholaracle/auth';
import type { IEmailTransport } from '@scholaracle/agents';
import {
  CommunicationLogRepository,
  StudentRepository,
  type ICommunicationLogData,
} from '@scholaracle/database';
import { authMiddleware } from '../../middleware/auth';
import { requireParent } from '../../middleware/requireRole';
import { createErrorHandler } from '../../middleware/errorHandler';
import { emailHistoryRouter } from './email-history';

/**
 * The email history of a child lists the caller's own emails about that child. It used to
 * list every adult's, so a co-parent could read the owner's mail (and the other way round).
 */
describe('/api/email-history', () => {
  let client: MongoClient;
  let database: Db;
  let app: Express;
  let logs: CommunicationLogRepository;
  let send: jest.Mock;
  const people = { owner: '', coParent: '' };
  const tokens = { owner: '', coParent: '' };
  let child = '';

  beforeAll(async () => {
    client = new MongoClient(process.env['MONGODB_URI'] ?? 'mongodb://localhost:27017');
    await client.connect();
    database = client.db('scholaracle_test_email_history');
    await database.dropDatabase();
    logs = new CommunicationLogRepository(database);

    const auth = new AuthService(database);
    const owner = await auth.register('robin.owner@example.com', 'Password123!', 'Robin Quill');
    const coParent = await auth.register('sky.coparent@example.com', 'Password123!', 'Sky Quill');
    if (!owner.user || !owner.token || !coParent.user || !coParent.token) {
      throw new Error('register');
    }
    people.owner = owner.user.id;
    people.coParent = coParent.user.id;
    tokens.owner = owner.token;
    tokens.coParent = coParent.token;

    const student = await new StudentRepository(database).create({
      userId: owner.user.id,
      name: 'Pip Quill',
      grade: 6,
      studentId: 'email-history-pip',
      sharedWith: [
        {
          userId: coParent.user.id,
          email: 'sky.coparent@example.com',
          role: 'parent',
          status: 'accepted',
          invitedAt: new Date(),
          acceptedAt: new Date(),
        },
      ],
    });
    child = student._id!.toString();

    send = jest.fn().mockResolvedValue({ messageId: 'resent-1' });
    app = express();
    app.use(express.json());
    app.use(
      '/api/email-history',
      authMiddleware(auth),
      requireParent,
      emailHistoryRouter({
        database,
        transport: { send } as unknown as IEmailTransport,
        fromEmail: 'hello@scholarmancy.test',
        fromName: 'Scholarmancy',
      })
    );
    app.use(createErrorHandler());
  });

  afterAll(async () => {
    await database.dropDatabase();
    await client.close();
  });

  beforeEach(async () => {
    await database.collection('communication_logs').deleteMany({});
    send.mockClear();
  });

  function email(overrides: Partial<ICommunicationLogData>): ICommunicationLogData {
    return {
      userId: people.owner,
      channel: 'email',
      type: 'notification',
      subject: "Pip's digest",
      content: '2 alert(s).',
      htmlContent: '<p>2 alerts</p>',
      status: 'sent',
      sentAt: new Date(),
      triggeredBy: 'scheduled',
      templateName: 'email_digest',
      ...overrides,
    };
  }

  async function seed(): Promise<Record<string, string>> {
    const ids: Record<string, string> = {};
    ids['owner'] = (
      await logs.create(
        email({
          recipientUserId: people.owner,
          kind: 'digest',
          studentIds: [child],
          recipientEmail: 'robin.owner@example.com',
          subject: 'owner digest',
        })
      )
    )._id!.toString();
    ids['coParent'] = (
      await logs.create(
        email({
          userId: people.coParent,
          recipientUserId: people.coParent,
          kind: 'digest',
          studentIds: [child],
          recipientEmail: 'sky.coparent@example.com',
          subject: 'co-parent digest',
        })
      )
    )._id!.toString();
    // Written before recipients were recorded: the child only in the older pair.
    ids['coParentLegacy'] = (
      await logs.create(
        email({
          userId: people.coParent,
          relatedEntityType: 'student',
          relatedEntityId: child,
          recipientEmail: 'sky.coparent@example.com',
          subject: 'co-parent legacy digest',
        })
      )
    )._id!.toString();
    return ids;
  }

  it("lists only the caller's own emails about a child", async () => {
    await seed();

    const asCoParent = await request(app)
      .get(`/api/email-history?studentId=${child}`)
      .set('Authorization', `Bearer ${tokens.coParent}`);
    const asOwner = await request(app)
      .get(`/api/email-history?studentId=${child}`)
      .set('Authorization', `Bearer ${tokens.owner}`);

    expect(asCoParent.status).toBe(200);
    expect(
      (asCoParent.body.data as { subject: string }[]).map((row) => row.subject).sort()
    ).toEqual(['co-parent digest', 'co-parent legacy digest']);
    expect((asOwner.body.data as { subject: string }[]).map((row) => row.subject)).toEqual([
      'owner digest',
    ]);
  });

  it("does not open another adult's email", async () => {
    const ids = await seed();

    const res = await request(app)
      .get(`/api/email-history/${ids['coParent']}`)
      .set('Authorization', `Bearer ${tokens.owner}`);
    const own = await request(app)
      .get(`/api/email-history/${ids['coParent']}`)
      .set('Authorization', `Bearer ${tokens.coParent}`);

    expect(res.status).toBe(404);
    expect(own.status).toBe(200);
  });

  it("resends to the caller's own current address, never the masked one on the row", async () => {
    const ids = await seed();

    const res = await request(app)
      .post(`/api/email-history/${ids['coParent']}/resend`)
      .set('Authorization', `Bearer ${tokens.coParent}`);

    expect(res.status).toBe(200);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]![0]).toMatchObject({ to: 'sky.coparent@example.com' });
    const resent = await database
      .collection('communication_logs')
      .findOne({ templateName: 'email_digest_resend' });
    expect(resent).toMatchObject({ recipientUserId: people.coParent, kind: 'digest' });
  });

  it("does not resend another adult's email", async () => {
    const ids = await seed();

    const res = await request(app)
      .post(`/api/email-history/${ids['coParent']}/resend`)
      .set('Authorization', `Bearer ${tokens.owner}`);

    expect(res.status).toBe(404);
    expect(send).not.toHaveBeenCalled();
  });
});
