/**
 * The 7 am email: one email per child, built from that child's rows in the owner's account,
 * and sent only to people who may see that child.
 *
 * These tests run the real flusher against a real (in-memory) database. Only the email
 * transport is faked, so no email leaves the machine.
 */

import { MongoMemoryServer } from 'mongodb-memory-server';
import { MongoClient, type Db } from 'mongodb';
import type { IEmailEnvelope, IEmailTransport, IGlanceInsightInput } from '@scholaracle/agents';
import { SERVER_AI_CONSENT_PURPOSE, SERVER_AI_CONSENT_TEXT_VERSION } from '@scholaracle/contracts';
import {
  ServerAiConsentRepository,
  SlcBindingRepository,
  StudentRepository,
} from '@scholaracle/database';
import { flushGlanceEmails } from './glance-flush';

/** Monday 30 November 2026, 7:00 am in Chicago. */
const NOW = new Date('2026-11-30T13:00:00Z');
const TIME_ZONE = 'America/Chicago';
const PAST_DUE = '2026-11-20T18:00:00.000Z';

const MAYA_EMAIL = [
  'Maya Math',
  'Maya essay',
  'Maya linked worksheet',
  'Maya quiz from her second portal',
  'Maya worksheet synced after linking',
];
const LEO_EMAIL = ['Leo Biology', 'Leo lab report'];
const EVERY_TITLE = [...MAYA_EMAIL, ...LEO_EMAIL, 'Unassigned reading log'];

describe('the 7 am email', () => {
  let mongo: MongoMemoryServer;
  let client: MongoClient;
  let db: Db;
  let sent: IEmailEnvelope[];
  const transport: IEmailTransport = {
    send: async (envelope) => {
      sent.push(envelope);
      return { messageId: `glance-${sent.length}` };
    },
  };
  const ids = { dana: '', sam: '', kim: '', maya: '' };

  async function addAdult(email: string, name: string): Promise<string> {
    const { insertedId } = await db.collection('users').insertOne({
      email,
      name,
      passwordHash: 'not-a-real-hash',
      timezone: TIME_ZONE,
      preferences: { notifications: { glanceSchedule: { enabled: true, time: '07:00' } } },
      createdAt: NOW,
      updatedAt: NOW,
    });
    return insertedId.toString();
  }

  function accepted(userId: string, email: string) {
    return {
      userId,
      email,
      role: 'parent' as const,
      status: 'accepted' as const,
      invitedAt: NOW,
      acceptedAt: NOW,
    };
  }

  function missing(title: string, courseExternalId: string, keys: Record<string, unknown>) {
    return {
      userId: ids.dana,
      deletedAt: null,
      ...keys,
      externalId: title,
      courseExternalId,
      record: { title, dueAt: PAST_DUE, status: 'missing' },
    };
  }

  /** Each email sent to this address: whose it is, and which of the household's titles it shows. */
  function inbox(address: string): { child: string; shows: string[] }[] {
    return sent
      .filter((envelope) => envelope.to === address)
      .map((envelope) => ({
        child: childOf(envelope),
        shows: EVERY_TITLE.filter((title) => envelope.html.includes(title)).sort(),
      }))
      .sort((a, b) => a.child.localeCompare(b.child));
  }

  async function flush(insightService?: Parameters<typeof flushGlanceEmails>[5]): Promise<void> {
    await flushGlanceEmails(
      db,
      transport,
      'glance@example.com',
      'Scholarmancy',
      'https://app.example.com',
      insightService,
      NOW
    );
  }

  beforeAll(async () => {
    mongo = await MongoMemoryServer.create();
    client = new MongoClient(mongo.getUri());
    await client.connect();
    db = client.db('glance_flush_test');
  });

  afterAll(async () => {
    await client.close();
    await mongo.stop();
  });

  beforeEach(async () => {
    await db.dropDatabase();
    sent = [];
    ids.dana = await addAdult('dana@example.com', 'Dana');
    ids.sam = await addAdult('sam@example.com', 'Sam');
    ids.kim = await addAdult('kim@example.com', 'Kim');

    const students = new StudentRepository(db);
    const maya = await students.create({
      userId: ids.dana,
      name: 'Maya',
      grade: 7,
      studentId: 'skyward:maya',
      sharedWith: [accepted(ids.sam, 'sam@example.com'), accepted(ids.kim, 'kim@example.com')],
    });
    ids.maya = maya._id?.toString() ?? '';
    await students.create({
      userId: ids.dana,
      name: 'Leo',
      grade: 9,
      studentId: 'leo',
      alertEmail: 'leo-tutor@example.com',
      sharedWith: [accepted(ids.kim, 'kim@example.com')],
    });

    await new SlcBindingRepository(db).upsert({
      userId: ids.dana,
      portalAccountId: 'portal-2',
      studentId: ids.maya,
      sourceId: 'source-2',
      studentExternalId: 'maya-portal-2',
    });
    await db.collection('slc_pending_student_reconciliation').insertOne({
      userId: ids.dana,
      studentExternalId: 'maya-before-linking',
      linkedStudentId: ids.maya,
    });

    const owned = { userId: ids.dana, deletedAt: null };
    await db.collection('slc_courses').insertMany([
      {
        ...owned,
        studentExternalId: 'maya',
        externalId: 'maya-math',
        record: { title: 'Maya Math' },
      },
      {
        ...owned,
        studentExternalId: 'leo',
        externalId: 'leo-biology',
        record: { title: 'Leo Biology' },
      },
    ]);
    await db.collection('slc_grade_snapshots').insertMany([
      {
        ...owned,
        studentExternalId: 'maya',
        courseExternalId: 'maya-math',
        record: { percentGrade: 91 },
      },
      {
        ...owned,
        studentExternalId: 'leo',
        courseExternalId: 'leo-biology',
        record: { percentGrade: 74 },
      },
    ]);
    await db.collection('slc_assignments').insertMany([
      missing('Maya essay', 'maya-math', { studentExternalId: 'maya' }),
      missing('Maya linked worksheet', 'maya-math', {
        studentId: ids.maya,
        studentExternalId: 'maya-before-linking',
      }),
      missing('Maya worksheet synced after linking', 'maya-math', {
        studentExternalId: 'maya-before-linking',
      }),
      missing('Maya quiz from her second portal', 'maya-math', {
        studentExternalId: 'maya-portal-2',
      }),
      missing('Leo lab report', 'leo-biology', { studentExternalId: 'leo' }),
      missing('Unassigned reading log', 'maya-math', { studentExternalId: null }),
    ]);
  });

  it("builds each child's email from that child's rows in the owner's account", async () => {
    await flush();

    expect(inbox('dana@example.com')).toEqual([
      { child: 'Leo', shows: LEO_EMAIL },
      { child: 'Maya', shows: MAYA_EMAIL },
    ]);
  });

  it("gives an adult shared on one child only that child's email, with all of that child's work", async () => {
    await flush();

    expect(inbox('sam@example.com')).toEqual([{ child: 'Maya', shows: MAYA_EMAIL }]);
  });

  it('gives an adult shared on both children what the owner gets', async () => {
    await flush();

    expect(inbox('kim@example.com')).toEqual([
      { child: 'Leo', shows: LEO_EMAIL },
      { child: 'Maya', shows: MAYA_EMAIL },
    ]);
  });

  it('sends to a listed address only the children that address may see', async () => {
    await db
      .collection('users')
      .updateMany(
        { email: { $in: ['sam@example.com', 'kim@example.com'] } },
        { $set: { 'preferences.notifications.glanceSchedule.enabled': false } }
      );
    await db.collection('users').updateOne(
      { email: 'dana@example.com' },
      {
        $set: {
          'preferences.notifications.digestSchedule': {
            recipients: 'specific',
            specificRecipients: [
              'sam@example.com',
              'leo-tutor@example.com',
              'outsider@example.com',
            ],
          },
        },
      }
    );

    await flush();

    expect(sent.map((envelope) => [envelope.to, childOf(envelope)]).sort()).toEqual([
      ['leo-tutor@example.com', 'Leo'],
      ['sam@example.com', 'Maya'],
    ]);

    // Each email is in the history of the account its address belongs to; the tutor's
    // address belongs to nobody's account, so that one is in nobody's "Messages to you".
    const rows = await db
      .collection('communication_logs')
      .find({ userId: ids.dana, kind: 'glance' })
      .toArray();
    const byChild = new Map(rows.map((row) => [String(row['subject']).split("'s")[0], row]));
    expect(byChild.get('Maya')).toMatchObject({
      recipientUserId: ids.sam,
      studentIds: [ids.maya],
      status: 'sent',
    });
    expect(byChild.get('Leo')?.['recipientUserId']).toBeUndefined();
  });

  /**
   * The "Today's Summary" paragraph sends the child's grades and missing work to the model.
   * It is written only when the account the email goes to and the child's account owner
   * both have server AI on.
   */
  describe('the AI paragraph and server AI consent', () => {
    let insight: { generateInsight: jest.Mock };

    async function turnOn(userId: string): Promise<void> {
      await new ServerAiConsentRepository(db).recordOptIn({
        userId,
        purpose: SERVER_AI_CONSENT_PURPOSE,
        consentTextVersion: SERVER_AI_CONSENT_TEXT_VERSION,
        source: 'jest',
      });
    }

    /** Each email that carries the paragraph, as [address, child]. */
    function withParagraph(): string[][] {
      return sent
        .filter((envelope) => envelope.html.includes('AI note about'))
        .map((envelope) => [envelope.to, childOf(envelope)])
        .sort();
    }

    beforeEach(() => {
      insight = {
        generateInsight: jest.fn(
          async (input: IGlanceInsightInput) => `AI note about ${input.studentName}`
        ),
      };
    });

    it('writes it when the recipient and the owner both have it on', async () => {
      await turnOn(ids.dana);
      await turnOn(ids.sam);

      await flush(insight);

      expect(withParagraph()).toEqual([
        ['dana@example.com', 'Leo'],
        ['dana@example.com', 'Maya'],
        ['sam@example.com', 'Maya'],
      ]);
    });

    it('makes no model call when the owner has it off', async () => {
      await turnOn(ids.sam);
      await turnOn(ids.kim);

      await flush(insight);

      expect(insight.generateInsight).not.toHaveBeenCalled();
      expect(withParagraph()).toEqual([]);
      expect(sent.length).toBeGreaterThan(0);
    });

    it('leaves it out for a recipient who has it off, even when the owner has it on', async () => {
      await turnOn(ids.dana);

      await flush(insight);

      expect(withParagraph()).toEqual([
        ['dana@example.com', 'Leo'],
        ['dana@example.com', 'Maya'],
      ]);
      expect(insight.generateInsight).toHaveBeenCalledTimes(2);
    });

    it('leaves it out for an address that belongs to no account', async () => {
      await turnOn(ids.dana);
      await db
        .collection('users')
        .updateMany(
          { email: { $in: ['sam@example.com', 'kim@example.com'] } },
          { $set: { 'preferences.notifications.glanceSchedule.enabled': false } }
        );
      await db.collection('users').updateOne(
        { email: 'dana@example.com' },
        {
          $set: {
            'preferences.notifications.digestSchedule': {
              recipients: 'specific',
              specificRecipients: ['leo-tutor@example.com'],
            },
          },
        }
      );

      await flush(insight);

      expect(sent.map((envelope) => envelope.to)).toEqual(['leo-tutor@example.com']);
      expect(insight.generateInsight).not.toHaveBeenCalled();
    });
  });

  it("keeps each person's own glance in their history, about the child", async () => {
    await flush();

    const samRows = await db
      .collection('communication_logs')
      .find({ recipientUserId: ids.sam })
      .toArray();
    expect(samRows).toHaveLength(1);
    expect(samRows[0]).toMatchObject({
      userId: ids.sam,
      kind: 'glance',
      channel: 'email',
      studentIds: [ids.maya],
      recipientEmail: 's***@example.com',
    });
    expect(samRows[0]?.['expiresAt']).toBeInstanceOf(Date);
  });
});

/** The child an email is about, from its subject ("Maya's Snapshot — Nov 30"). */
function childOf(envelope: IEmailEnvelope): string {
  return envelope.subject.split("'s Snapshot")[0] ?? '';
}
