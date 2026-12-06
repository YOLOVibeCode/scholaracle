import { MongoClient, ObjectId, type Db } from 'mongodb';
import { MESSAGE_RECORD_RETENTION_DAYS } from '@scholaracle/contracts';
import { CommunicationLogRepository } from './CommunicationLogRepository';
import type { ICommunicationLogData } from '../../models/CommunicationLog';

/**
 * "Messages to you": each person sees the rows sent to them, and older rows kept under their
 * account, and nothing another adult was sent about the same child.
 */
describe('CommunicationLogRepository: a person’s own messages', () => {
  const OWNER = new ObjectId().toHexString();
  const CO_PARENT = new ObjectId().toHexString();
  const CHILD_A = new ObjectId().toHexString();
  const CHILD_B = new ObjectId().toHexString();
  let client: MongoClient;
  let database: Db;
  let repository: CommunicationLogRepository;

  beforeAll(async () => {
    client = new MongoClient(process.env['MONGODB_URI'] ?? 'mongodb://localhost:27017');
    await client.connect();
    database = client.db('scholaracle_test_message_history');
    repository = new CommunicationLogRepository(database);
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
      userId: OWNER,
      channel: 'email',
      type: 'notification',
      subject: 'Subject',
      content: 'Body',
      status: 'sent',
      triggeredBy: 'system',
      ...overrides,
    };
  }

  it('keeps every row for a year from when it was written', async () => {
    const createdAt = new Date('2026-12-01T10:00:00.000Z');
    const log = await repository.create(row({ createdAt }));

    const stored = await database.collection('communication_logs').findOne({ _id: log._id });
    expect(stored?.['expiresAt']).toEqual(
      new Date(createdAt.getTime() + MESSAGE_RECORD_RETENTION_DAYS * 24 * 60 * 60 * 1000)
    );
  });

  it('writes a row under the id chosen before the message went out, with its summary', async () => {
    const id = new ObjectId().toHexString();
    const summary = {
      generatedAt: '2026-12-04T22:00:00.000Z',
      children: [
        {
          studentId: CHILD_A,
          name: 'Kit',
          missingTotal: 2,
          missingNew: 1,
          items: [{ title: 'Lab report', course: 'Biology', daysAgo: 3, isNew: true }],
        },
      ],
    };

    const log = await repository.create(
      row({ id, channel: 'sms', kind: 'text_summary', recipientUserId: OWNER, summary })
    );

    expect(log._id?.toHexString()).toBe(id);
    const stored = await database
      .collection('communication_logs')
      .findOne({ _id: new ObjectId(id) });
    expect(stored?.['summary']).toEqual(summary);
    // The id is the row's own, not a field beside it.
    expect(stored).not.toHaveProperty('id');
    expect((await repository.findOwnById(id, OWNER))?.summary).toEqual(summary);
  });

  it('ignores a chosen id that is not one, and the database picks it', async () => {
    const log = await repository.create(row({ id: 'not-an-id' }));
    expect(log._id).toBeInstanceOf(ObjectId);
    expect(
      await database.collection('communication_logs').countDocuments({ id: { $exists: true } })
    ).toBe(0);
  });

  it('lists what was sent to the person and their older rows, never another adult’s', async () => {
    await repository.create(row({ recipientUserId: OWNER, kind: 'alert', subject: 'to owner' }));
    // Kept under the owner's account before recipients were recorded.
    await repository.create(row({ subject: 'legacy owner row' }));
    // The co-parent's copy of the same alert, about the same child.
    await repository.create(
      row({
        userId: CO_PARENT,
        recipientUserId: CO_PARENT,
        kind: 'alert',
        studentIds: [CHILD_A],
        subject: 'to co-parent',
      })
    );
    // An invitation the owner sent to somebody with no account: caused by them, not to them.
    await repository.create(row({ kind: 'invite', subject: 'invite the owner sent' }));
    // A staff mailing row: it sent nothing.
    await repository.create(row({ triggeredBy: 'admin', subject: 'staff row' }));
    // A support ticket is not a message.
    await repository.create(
      row({ recipientUserId: OWNER, channel: 'support_ticket', subject: 'ticket' })
    );

    const owner = await repository.findOwnPage(OWNER, { limit: 10 });
    const coParent = await repository.findOwnPage(CO_PARENT, { limit: 10 });

    expect(owner.logs.map((l) => l.subject).sort()).toEqual(['legacy owner row', 'to owner']);
    expect(coParent.logs.map((l) => l.subject)).toEqual(['to co-parent']);
  });

  it('pages newest first with a cursor, without repeating or skipping same-moment rows', async () => {
    const at = new Date('2026-11-30T12:00:00.000Z');
    for (let i = 0; i < 5; i += 1) {
      await repository.create(
        row({
          recipientUserId: OWNER,
          kind: 'alert',
          subject: `m${i}`,
          // Two rows share each moment.
          createdAt: new Date(at.getTime() + Math.floor(i / 2) * 1000),
        })
      );
    }

    const seen: string[] = [];
    let cursor: string | undefined;
    for (let pages = 0; pages < 5; pages += 1) {
      const page = await repository.findOwnPage(OWNER, {
        limit: 2,
        ...(cursor !== undefined ? { cursor } : {}),
      });
      seen.push(...page.logs.map((l) => l.subject ?? ''));
      if (page.nextCursor === null) break;
      cursor = page.nextCursor;
    }

    expect(seen).toHaveLength(5);
    expect(new Set(seen).size).toBe(5);
    expect(seen.slice(0, 1)).toEqual(['m4']);
  });

  it('filters by child (new and older rows), channel and kind', async () => {
    await repository.create(
      row({ recipientUserId: OWNER, kind: 'alert', studentIds: [CHILD_A], subject: 'A alert' })
    );
    await repository.create(
      row({
        recipientUserId: OWNER,
        kind: 'text_summary',
        channel: 'sms',
        studentIds: [CHILD_A, CHILD_B],
        subject: 'A+B text',
      })
    );
    await repository.create(
      row({ relatedEntityType: 'student', relatedEntityId: CHILD_A, subject: 'A legacy' })
    );
    await repository.create(
      row({ recipientUserId: OWNER, kind: 'digest', studentIds: [CHILD_B], subject: 'B digest' })
    );

    const aboutA = await repository.findOwnPage(OWNER, { limit: 10, studentId: CHILD_A });
    const texts = await repository.findOwnPage(OWNER, { limit: 10, channel: 'sms' });
    const digests = await repository.findOwnPage(OWNER, { limit: 10, kind: 'digest' });

    expect(aboutA.logs.map((l) => l.subject).sort()).toEqual(['A alert', 'A legacy', 'A+B text']);
    expect(texts.logs.map((l) => l.subject)).toEqual(['A+B text']);
    expect(digests.logs.map((l) => l.subject)).toEqual(['B digest']);
  });

  it('opens one row only for the person it is theirs', async () => {
    const coParentRow = await repository.create(
      row({ userId: OWNER, recipientUserId: CO_PARENT, kind: 'glance', subject: 'glance' })
    );
    const id = coParentRow._id!.toHexString();

    expect(await repository.findOwnById(id, CO_PARENT)).not.toBeNull();
    // The owner's setting sent it, but it went to the co-parent.
    expect(await repository.findOwnById(id, OWNER)).toBeNull();
    expect(await repository.findOwnById('not-an-id', CO_PARENT)).toBeNull();
  });

  it('lists only the caller’s own emails about a child', async () => {
    await repository.create(
      row({ recipientUserId: OWNER, kind: 'digest', studentIds: [CHILD_A], subject: 'mine' })
    );
    await repository.create(
      row({
        userId: CO_PARENT,
        recipientUserId: CO_PARENT,
        kind: 'digest',
        studentIds: [CHILD_A],
        subject: 'theirs',
      })
    );
    await repository.create(
      row({
        userId: CO_PARENT,
        relatedEntityType: 'student',
        relatedEntityId: CHILD_A,
        subject: 'their legacy row',
      })
    );

    const result = await repository.findOwnAboutStudentPaginated(OWNER, CHILD_A, {
      channel: 'email',
      page: 1,
      limit: 10,
    });

    expect(result.logs.map((l) => l.subject)).toEqual(['mine']);
    expect(result.total).toBe(1);
  });

  it('deletes everything sent to an account, whoever’s row it was', async () => {
    await repository.create(row({ userId: OWNER, recipientUserId: CO_PARENT, kind: 'glance' }));
    await repository.create(row({ userId: CO_PARENT, recipientUserId: CO_PARENT, kind: 'alert' }));
    await repository.create(row({ userId: OWNER, recipientUserId: OWNER, kind: 'alert' }));

    expect(await repository.deleteByRecipientUserId(CO_PARENT)).toBe(2);
    expect(await database.collection('communication_logs').countDocuments()).toBe(1);
  });

  describe('provider status callbacks', () => {
    async function textWith(status: ICommunicationLogData['status']): Promise<string> {
      const providerId = `SM${new ObjectId().toHexString()}`;
      await repository.create(row({ channel: 'sms', status, providerId, kind: 'alert' }));
      return providerId;
    }

    async function statusOf(providerId: string): Promise<Record<string, unknown> | null> {
      return database.collection('communication_logs').findOne({ providerId });
    }

    it('never takes a delivered text back to sent or pending', async () => {
      const sid = await textWith('sent');
      expect(await repository.updateDeliveryStatusByProviderId(sid, 'delivered')).toBe(true);

      expect(await repository.updateDeliveryStatusByProviderId(sid, 'sent')).toBe(false);
      expect(await repository.updateDeliveryStatusByProviderId(sid, 'pending')).toBe(false);
      expect(await repository.updateDeliveryStatusByProviderId(sid, 'failed', 'twilio_30003')).toBe(
        false
      );

      const stored = await statusOf(sid);
      expect(stored?.['status']).toBe('delivered');
      expect(stored?.['failureReason']).toBeUndefined();
    });

    it('keeps the failure code with a failure', async () => {
      const sid = await textWith('sent');

      await repository.updateDeliveryStatusByProviderId(sid, 'failed', 'twilio_30003');

      const stored = await statusOf(sid);
      expect(stored?.['status']).toBe('failed');
      expect(stored?.['failureReason']).toBe('twilio_30003');
      expect(stored?.['failedAt']).toBeInstanceOf(Date);
    });

    it('moves forward from pending to sent', async () => {
      const sid = await textWith('pending');
      expect(await repository.updateDeliveryStatusByProviderId(sid, 'sent')).toBe(true);
      expect((await statusOf(sid))?.['status']).toBe('sent');
    });
  });
});

describe('CommunicationLogRepository: no live sign-in link is kept', () => {
  let client: MongoClient;
  let database: Db;

  beforeAll(async () => {
    client = new MongoClient(process.env['MONGODB_URI'] ?? 'mongodb://localhost:27017');
    await client.connect();
    database = client.db('scholaracle_test_message_tokens');
  });

  afterAll(async () => {
    await database.dropDatabase();
    await client.close();
  });

  it('drops the token of a sign-in or invitation link, in text and HTML', async () => {
    const log = await new CommunicationLogRepository(database).create({
      userId: new ObjectId().toHexString(),
      channel: 'email',
      type: 'notification',
      kind: 'sign_in',
      subject: 'Your sign-in link',
      content: 'Open https://scholarmancy.test/magic?token=SECRET123 or /login?magic=KID456 now.',
      htmlContent:
        '<a href="https://scholarmancy.test/magic?ref=mail&amp;token=SECRET123">Sign in</a>',
      status: 'sent',
      triggeredBy: 'system',
    });

    const stored = await database.collection('communication_logs').findOne({ _id: log._id });
    expect(JSON.stringify(stored)).not.toMatch(/SECRET123|KID456/);
    expect(stored?.['content']).toBe(
      'Open https://scholarmancy.test/magic?token=redacted or /login?magic=redacted now.'
    );
    expect(stored?.['htmlContent']).toContain('&amp;token=redacted');
  });

  it('drops the code of a short link, which signs its recipient in once', async () => {
    const log = await new CommunicationLogRepository(database).create({
      userId: new ObjectId().toHexString(),
      channel: 'sms',
      type: 'notification',
      kind: 'text_summary',
      content: 'Scholarmancy: Kit 2 missing. scholarmancy.com/s/Ab3xK9pQ2z Reply STOP to opt out.',
      status: 'sent',
      triggeredBy: 'system',
    });

    const stored = await database.collection('communication_logs').findOne({ _id: log._id });
    expect(stored?.['content']).toBe(
      'Scholarmancy: Kit 2 missing. scholarmancy.com/s/redacted Reply STOP to opt out.'
    );
  });
});
