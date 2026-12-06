/**
 * The two texted summaries, composed against a real (in-memory) database: which children a
 * person gets, how much is missing and how much is new, and the short link to the text's own
 * record. Nothing is sent here.
 */

import { MongoMemoryServer } from 'mongodb-memory-server';
import { MongoClient, ObjectId, type Db } from 'mongodb';
import { SCHOLARMANCY_SMS_PURPOSE } from '@scholaracle/contracts';
import { SmsConsentRepository, type ICreateShortLinkInput } from '@scholaracle/database';
import { DailyTextSummaryComposer, textSummaryChildrenOf } from './DailyTextSummaryComposer';
import { MissingSummaryTextComposer } from './MissingSummaryTextComposer';

const NOW = new Date('2026-12-04T22:00:00.000Z');
const SINCE = new Date('2026-12-03T22:00:00.000Z');
const OWNER_PHONE = '+15125550100';
const ADULT_PHONE = '+15125550111';
const LINK = 'https://scholarmancy.com/s/Ab3xK9pQ2z';
const TAIL = 'scholarmancy.com/s/Ab3xK9pQ2z Reply STOP to opt out.';

interface IFamily {
  readonly owner: string;
  readonly adult: string;
  readonly stranger: string;
  /** Shared with the other adult, who chose text for this child. */
  readonly kit: string;
  /** The owner's only. */
  readonly lou: string;
  /** The owner turned texts off for this child. */
  readonly mo: string;
}

describe('texted summaries', () => {
  let mongo: MongoMemoryServer;
  let client: MongoClient;
  let db: Db;
  let links: { createShortLink: jest.Mock };
  let family: IFamily;

  beforeAll(async () => {
    mongo = await MongoMemoryServer.create();
    client = new MongoClient(mongo.getUri());
    await client.connect();
    db = client.db('text_summary_composers_test');
  });

  afterAll(async () => {
    await client.close();
    await mongo.stop();
  });

  function account(id: ObjectId, phone: string, texts: boolean): Record<string, unknown> {
    return {
      _id: id,
      email: `${id.toHexString()}@example.com`,
      passwordHash: 'x',
      name: 'A Parent',
      role: 'parent',
      phone,
      smsConsent: texts,
      timezone: 'America/Chicago',
      preferences: { notifications: { push: true, email: true, sms: texts } },
    };
  }

  function assignment(
    studentId: string,
    externalId: string,
    title: string,
    status: string,
    dueAt: string
  ): Record<string, unknown> {
    return {
      userId: family.owner,
      studentId,
      provider: 'canvas',
      adapterId: 'com.canvas.test',
      studentExternalId: `portal-${studentId}`,
      courseExternalId: 'course-bio',
      externalId,
      observedAt: NOW,
      deletedAt: null,
      record: { title, status, dueAt },
    };
  }

  function missingAlert(
    studentId: string,
    externalId: string,
    title: string,
    dueAt: string,
    createdAt: Date,
    baseline = false
  ): Record<string, unknown> {
    return {
      userId: family.owner,
      studentId,
      type: 'missing_assignment',
      severity: 'critical',
      message: `Missing assignment: ${title}`,
      createdAt,
      relatedData: {
        externalId,
        title,
        assignment: title,
        dueAt,
        ...(baseline ? { baseline: true } : {}),
      },
    };
  }

  beforeEach(async () => {
    for (const name of [
      'users',
      'students',
      'sms_consents',
      'slc_assignments',
      'slc_courses',
      'alerts',
    ]) {
      await db.collection(name).deleteMany({});
    }
    const ownerId = new ObjectId();
    const adultId = new ObjectId();
    const strangerId = new ObjectId();
    const [kit, lou, mo] = [new ObjectId(), new ObjectId(), new ObjectId()];
    family = {
      owner: ownerId.toHexString(),
      adult: adultId.toHexString(),
      stranger: strangerId.toHexString(),
      kit: kit.toHexString(),
      lou: lou.toHexString(),
      mo: mo.toHexString(),
    };
    await db.collection('users').insertMany([
      account(ownerId, OWNER_PHONE, true),
      // The other adult's own account has no number: their row for the child decides (they
      // opted in from the inviter's link, on the row's number).
      account(adultId, '', false),
      account(strangerId, '+15125550122', true),
    ]);
    const now = new Date();
    await db.collection('students').insertMany([
      {
        _id: kit,
        // As the repository stores it.
        userId: ownerId,
        name: 'Kit Example',
        dataSources: [],
        sharedWith: [
          {
            userId: family.adult,
            email: `${family.adult}@example.com`,
            role: 'parent',
            status: 'accepted',
            invitedAt: now,
            acceptedAt: now,
            phone: ADULT_PHONE,
            receiveAlerts: true,
            alertChannels: ['email', 'sms'],
            delivery: 'digest',
          },
        ],
        createdAt: now,
        updatedAt: now,
      },
      {
        _id: lou,
        userId: ownerId,
        name: 'Lou Example',
        dataSources: [],
        sharedWith: [],
        createdAt: now,
        updatedAt: now,
      },
      {
        _id: mo,
        userId: ownerId,
        name: 'Mo Example',
        dataSources: [],
        sharedWith: [],
        ownerAlertPrefs: { receiveAlerts: true, alertChannels: ['email'], textsOff: true },
        createdAt: now,
        updatedAt: now,
      },
    ]);
    const consents = new SmsConsentRepository(db);
    for (const phone of [OWNER_PHONE, ADULT_PHONE]) {
      await consents.recordOptIn({
        phoneE164: phone,
        purpose: SCHOLARMANCY_SMS_PURPOSE,
        consentTextVersion: 'test',
        source: '/register',
      });
    }
    await db.collection('slc_courses').insertOne({
      userId: family.owner,
      externalId: 'course-bio',
      deletedAt: null,
      record: { name: 'Biology' },
    });
    await db
      .collection('slc_assignments')
      .insertMany([
        assignment(family.kit, 'k-1', 'Lab report', 'missing', '2026-12-02T18:00:00.000Z'),
        assignment(family.kit, 'k-2', 'Cell diagram', 'missing', '2026-11-20T18:00:00.000Z'),
        assignment(family.kit, 'k-3', 'Reading', 'missing', '2026-12-03T18:00:00.000Z'),
        assignment(family.kit, 'k-4', 'Quiz', 'graded', '2026-12-01T18:00:00.000Z'),
        assignment(family.lou, 'l-1', 'Essay', 'missing', '2026-11-30T18:00:00.000Z'),
        assignment(family.mo, 'm-1', 'Poster', 'missing', '2026-11-30T18:00:00.000Z'),
      ]);
    links = {
      createShortLink: jest.fn((input: ICreateShortLinkInput) =>
        Promise.resolve({ code: 'Ab3xK9pQ2z', url: LINK, expiresAt: NOW, input })
      ),
    };
  });

  describe('the daily summary', () => {
    const composer = (): DailyTextSummaryComposer => new DailyTextSummaryComposer(db, links);

    it('names each child the owner gets texts about, with what is missing and what is new', async () => {
      await db.collection('alerts').insertMany([
        // New since the last summary.
        missingAlert(
          family.kit,
          'k-1',
          'Lab report',
          '2026-12-02T18:00:00.000Z',
          new Date('2026-12-04T15:00:00Z')
        ),
        missingAlert(
          family.kit,
          'k-3',
          'Reading',
          '2026-12-03T18:00:00.000Z',
          new Date('2026-12-04T16:00:00Z')
        ),
        // Told before the last summary.
        missingAlert(
          family.kit,
          'k-2',
          'Cell diagram',
          '2026-11-20T18:00:00.000Z',
          new Date('2026-11-21T15:00:00Z')
        ),
        // What a source's first sync found is not news.
        missingAlert(
          family.lou,
          'l-1',
          'Essay',
          '2026-11-30T18:00:00.000Z',
          new Date('2026-12-04T15:00:00Z'),
          true
        ),
      ]);

      const summary = await composer().compose(family.owner, SINCE, NOW);

      expect(summary.outcome).toBe('ready');
      if (summary.outcome !== 'ready') return;
      expect(summary.phone).toBe(OWNER_PHONE);
      // Mo is left out: the owner turned texts off for Mo.
      expect(summary.studentIds).toEqual([family.kit, family.lou]);
      expect(summary.text.body).toBe(`Scholarmancy: Kit 3 missing (2 new), Lou 1. ${TAIL}`);
      const [kit, lou] = summary.text.summary.children;
      expect(kit).toMatchObject({
        studentId: family.kit,
        name: 'Kit',
        missingTotal: 3,
        missingNew: 2,
      });
      expect(kit?.items.map((i) => [i.title, i.course, i.isNew])).toEqual([
        ['Lab report', 'Biology', true],
        ['Reading', 'Biology', true],
        ['Cell diagram', 'Biology', false],
      ]);
      expect(lou).toMatchObject({ studentId: family.lou, missingTotal: 1, missingNew: 0 });
      expect(summary.text.summary.generatedAt).toBe(NOW.toISOString());
    });

    it('links the text to its own record, signing its person in', async () => {
      const summary = await composer().compose(family.owner, SINCE, NOW);

      if (summary.outcome !== 'ready') throw new Error('no summary');
      expect(summary.text.logId).toMatch(/^[a-f0-9]{24}$/);
      expect(links.createShortLink).toHaveBeenCalledTimes(1);
      expect(links.createShortLink).toHaveBeenCalledWith({
        recipientUserId: family.owner,
        targetPath: `/dashboard/messages/${summary.text.logId}`,
        kind: 'text_summary',
        signIn: true,
      });
    });

    it('gives the other adult only the children shared with them by text, whatever they chose for delivery', async () => {
      const summary = await composer().compose(family.adult, SINCE, NOW);

      if (summary.outcome !== 'ready') throw new Error('no summary');
      expect(summary.phone).toBe(ADULT_PHONE);
      expect(summary.studentIds).toEqual([family.kit]);
      expect(summary.text.body).toBe(`Scholarmancy: Kit 3 missing. ${TAIL}`);
    });

    // An adult a child is shared with: texts follow their own account, as the owner's do.
    describe("the other adult's texts follow their own account", () => {
      const ACCOUNT_PHONE = '+15125550133';

      /** The other adult's account gets a number, the opt-in and the SMS switch. */
      async function adultTurnsTextsOn(): Promise<void> {
        await db.collection('users').updateOne(
          { _id: new ObjectId(family.adult) },
          {
            $set: {
              phone: ACCOUNT_PHONE,
              smsConsent: true,
              'preferences.notifications.sms': true,
            },
          }
        );
        await new SmsConsentRepository(db).recordOptIn({
          phoneE164: ACCOUNT_PHONE,
          purpose: SCHOLARMANCY_SMS_PURPOSE,
          consentTextVersion: 'test',
          source: '/dashboard/settings',
        });
      }

      /** Shares Lou with the other adult too, as accepting an invitation writes the row. */
      async function shareLou(fields: Record<string, unknown> = {}): Promise<void> {
        const now = new Date();
        await db.collection('students').updateOne(
          { _id: new ObjectId(family.lou) },
          {
            $set: {
              sharedWith: [
                {
                  userId: family.adult,
                  email: `${family.adult}@example.com`,
                  role: 'parent',
                  status: 'accepted',
                  invitedAt: now,
                  acceptedAt: now,
                  receiveAlerts: true,
                  alertChannels: ['email', 'push'],
                  ...fields,
                },
              ],
            },
          }
        );
      }

      it('includes every child shared with them, at their account number, though the row never chose text', async () => {
        await adultTurnsTextsOn();
        await shareLou();

        const summary = await composer().compose(family.adult, SINCE, NOW);

        if (summary.outcome !== 'ready') throw new Error('no summary');
        expect(summary.phone).toBe(ACCOUNT_PHONE);
        expect(summary.studentIds).toEqual([family.kit, family.lou]);
        expect(summary.text.body).toBe(`Scholarmancy: Kit 3 missing, Lou 1. ${TAIL}`);
      });

      it('leaves out only the child they turned texts off for', async () => {
        await adultTurnsTextsOn();
        await shareLou({ textsOff: true });

        const children = await textSummaryChildrenOf(db, family.adult);

        expect(children.map((c) => [c.student._id?.toHexString(), c.phone])).toEqual([
          [family.kit, ACCOUNT_PHONE],
        ]);
      });

      it('has nothing for them when their account has a number with texts off, even with an old row number', async () => {
        await db
          .collection('users')
          .updateOne({ _id: new ObjectId(family.adult) }, { $set: { phone: ACCOUNT_PHONE } });
        await shareLou({ phone: '+15125550134', alertChannels: ['email', 'sms'] });

        expect(await composer().compose(family.adult, SINCE, NOW)).toEqual({ outcome: 'no_texts' });
      });

      it("leaves the owner's summary as it was", async () => {
        await adultTurnsTextsOn();
        await shareLou();

        const summary = await composer().compose(family.owner, SINCE, NOW);

        if (summary.outcome !== 'ready') throw new Error('no summary');
        expect(summary.phone).toBe(OWNER_PHONE);
        expect(summary.studentIds).toEqual([family.kit, family.lou]);
      });
    });

    it('leaves out a child whose missing work the person does not want', async () => {
      await db.collection('students').updateOne(
        { _id: new ObjectId(family.lou) },
        {
          $set: {
            ownerAlertPrefs: {
              receiveAlerts: true,
              alertChannels: ['email'],
              alertTypes: ['grade_drop'],
            },
          },
        }
      );

      const children = await textSummaryChildrenOf(db, family.owner);

      expect(children.map((c) => c.student._id?.toHexString())).toEqual([family.kit]);
    });

    it('sends nothing when nothing is missing', async () => {
      await db
        .collection('slc_assignments')
        .updateMany({}, { $set: { 'record.status': 'submitted' } });

      expect(await composer().compose(family.owner, SINCE, NOW)).toEqual({
        outcome: 'nothing_missing',
      });
      expect(links.createShortLink).not.toHaveBeenCalled();
    });

    it('has nothing for a person who gets no child’s texts', async () => {
      expect(await composer().compose(family.stranger, SINCE, NOW)).toEqual({
        outcome: 'no_texts',
      });
      await db
        .collection('users')
        .updateOne(
          { _id: new ObjectId(family.owner) },
          { $set: { 'preferences.notifications.sms': false } }
        );
      expect(await composer().compose(family.owner, SINCE, NOW)).toEqual({ outcome: 'no_texts' });
    });
  });

  describe('the text after a sync', () => {
    const composer = (): MissingSummaryTextComposer =>
      new MissingSummaryTextComposer(db, links, () => NOW);

    it('counts what this sync found as new, and everything missing as the total', async () => {
      const text = await composer().compose({
        recipientUserId: family.owner,
        studentId: family.kit,
        triggerData: {
          studentName: 'Kit Example',
          missingCount: 2,
          missingItems: [
            {
              title: 'Lab report',
              course: 'Biology',
              dueAt: '2026-12-02T18:00:00.000Z',
              daysAgo: 2,
            },
            { title: 'Reading', course: 'Biology', dueAt: '2026-12-03T18:00:00.000Z', daysAgo: 1 },
          ],
        },
      });

      expect(text?.body).toBe(`Scholarmancy: Kit 2 new missing (3 total). ${TAIL}`);
      expect(text?.summary.children).toHaveLength(1);
      expect(text?.summary.children[0]).toMatchObject({
        studentId: family.kit,
        missingTotal: 3,
        missingNew: 2,
      });
      expect(text?.summary.children[0]?.items.filter((i) => i.isNew).map((i) => i.title)).toEqual([
        'Lab report',
        'Reading',
      ]);
      expect(links.createShortLink).toHaveBeenCalledWith({
        recipientUserId: family.owner,
        targetPath: `/dashboard/messages/${text?.logId}`,
        kind: 'missing_summary',
        signIn: true,
      });
    });

    it('reads a single new assignment by its id', async () => {
      const text = await composer().compose({
        recipientUserId: family.adult,
        studentId: family.kit,
        triggerData: {
          externalId: 'k-3',
          title: 'Reading',
          assignment: 'Reading',
          course: 'Biology',
          dueAt: '2026-12-03T18:00:00.000Z',
          daysAgo: 1,
        },
      });

      expect(text?.body).toBe(`Scholarmancy: Kit 1 new missing (3 total). ${TAIL}`);
    });

    it('still shows and counts new work the board does not list yet', async () => {
      const text = await composer().compose({
        recipientUserId: family.owner,
        studentId: family.lou,
        triggerData: {
          externalId: 'l-9',
          title: 'Map quiz',
          course: 'Geography',
          dueAt: '2026-12-04T18:00:00.000Z',
          daysAgo: 0,
        },
      });

      expect(text?.body).toBe(`Scholarmancy: Lou 1 new missing (2 total). ${TAIL}`);
      expect(text?.summary.children[0]?.items[0]).toMatchObject({ title: 'Map quiz', isNew: true });
    });

    it('is not made for a person who cannot see the child', async () => {
      const text = await composer().compose({
        recipientUserId: family.adult,
        studentId: family.lou,
        triggerData: { title: 'Essay' },
      });

      expect(text).toBeNull();
      expect(links.createShortLink).not.toHaveBeenCalled();
    });
  });
});
