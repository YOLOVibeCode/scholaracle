/**
 * The escalation rule, run against a real (in-memory) database with the real gate, short links
 * and message records. Only the relay is faked, so no text leaves the machine.
 */

import { MongoMemoryServer } from 'mongodb-memory-server';
import { MongoClient, ObjectId, type Db } from 'mongodb';
import { SCHOLARMANCY_SMS_PURPOSE } from '@scholaracle/contracts';
import {
  CommunicationLogRepository,
  MissingEscalationRepository,
  ShortLinkService,
  SmsConsentRepository,
} from '@scholaracle/database';
import {
  GuardedSmsSender,
  MissingWorkEscalator,
  SmsRelayError,
  recordEscalationEvent,
  type NoctusoftSmsRelayClient,
} from '@scholaracle/agents';
import { logger } from '../logger';
import { TextSummaryFlusher } from './text-summary-flush';

/** Friday 4 Dec 2026, 10:00 in Chicago. */
const FRI_10AM = new Date('2026-12-04T16:00:00.000Z');
const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
const MON_10AM = new Date(FRI_10AM.getTime() + 3 * DAY);
const TUE_10AM = new Date(FRI_10AM.getTime() + 4 * DAY);
const OWNER_PHONE = '+15125550100';
const ADULT_PHONE = '+15125550111';
const WEB = 'https://scholarmancy.com';
const LINK_TEXT = /scholarmancy\.com\/s\/([0-9A-Za-z]{10}) Reply STOP to opt out\.$/;

describe('the escalation rule', () => {
  let mongo: MongoMemoryServer;
  let client: MongoClient;
  let db: Db;
  let relaySend: jest.Mock;
  let ownerId: ObjectId;
  let adultId: ObjectId;
  let childId: ObjectId;

  beforeAll(async () => {
    mongo = await MongoMemoryServer.create();
    client = new MongoClient(mongo.getUri());
    await client.connect();
    db = client.db('missing_escalation_test');
    // As in production (database/src/indexes.ts).
    await db
      .collection('missing_escalation_claims')
      .createIndex({ userId: 1, studentId: 1, day: 1 }, { unique: true });
    await db.collection('text_summary_state').createIndex({ userId: 1 }, { unique: true });
  });

  afterAll(async () => {
    await client.close();
    await mongo.stop();
  });

  beforeEach(async () => {
    for (const name of [
      'users',
      'students',
      'sms_consents',
      'sms_digest_pending',
      'communication_logs',
      'short_links',
      'text_summary_state',
      'missing_escalation_claims',
      'missing_escalation_events',
      'slc_assignments',
      'alerts',
    ]) {
      await db.collection(name).deleteMany({});
    }
    jest.spyOn(logger, 'info').mockImplementation(() => undefined);
    jest.spyOn(logger, 'warn').mockImplementation(() => undefined);
    relaySend = jest.fn().mockResolvedValue({ messageSid: 'SM-escalation' });
    ownerId = new ObjectId();
    adultId = new ObjectId();
    childId = new ObjectId();
    await db.collection('users').insertOne(account(ownerId, OWNER_PHONE, {}));
    await db.collection('students').insertOne({
      _id: childId,
      userId: ownerId,
      name: 'Kit Example',
      dataSources: [],
      sharedWith: [],
    });
    await new SmsConsentRepository(db).recordOptIn({
      phoneE164: OWNER_PHONE,
      purpose: SCHOLARMANCY_SMS_PURPOSE,
      consentTextVersion: 'test',
      source: '/register',
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  function account(
    id: ObjectId,
    phone: string,
    extra: Record<string, unknown>
  ): Record<string, unknown> {
    return {
      _id: id,
      email: `${id.toHexString()}@example.com`,
      passwordHash: 'x',
      name: 'A Parent',
      role: 'parent',
      phone,
      smsConsent: true,
      timezone: 'America/Chicago',
      preferences: {
        notifications: {
          push: true,
          email: true,
          sms: true,
          quietHours: { enabled: true, start: '22:00', end: '07:00', criticalOverride: true },
        },
      },
      ...extra,
    };
  }

  /** Work the board lists as missing (due in the past, marked missing). */
  async function missing(externalId: string, title: string, dueAt = '2026-12-01T18:00:00.000Z') {
    await db.collection('slc_assignments').insertOne({
      userId: ownerId.toHexString(),
      studentId: childId.toHexString(),
      provider: 'canvas',
      adapterId: 'com.canvas.test',
      courseExternalId: 'course-bio',
      externalId,
      observedAt: FRI_10AM,
      deletedAt: null,
      record: { title, status: 'missing', dueAt },
    });
  }

  /** The alert the react raised when it first saw the work missing. */
  async function alertAt(externalId: string, title: string, createdAt: Date, baseline = false) {
    await db.collection('alerts').insertOne({
      userId: ownerId.toHexString(),
      studentId: childId.toHexString(),
      type: 'missing_assignment',
      severity: 'critical',
      createdAt,
      relatedData: {
        externalId,
        title,
        assignment: title,
        dueAt: '2026-12-01T18:00:00.000Z',
        ...(baseline ? { baseline: true } : {}),
      },
    });
  }

  /** What the react does when it finds `n` items newly missing (rule 1's trigger). */
  async function reactFinds(n: number, at: Date): Promise<boolean> {
    const items: Record<string, unknown>[] = [];
    for (let i = 0; i < n; i += 1) {
      await missing(`n-${i}`, `New work ${i}`);
      items.push({
        externalId: `n-${i}`,
        title: `New work ${i}`,
        dueAt: '2026-12-01T18:00:00.000Z',
      });
    }
    return recordEscalationEvent(db, { studentId: childId.toHexString(), items, at });
  }

  function escalator(): MissingWorkEscalator {
    const sender = new GuardedSmsSender(
      { send: relaySend } as unknown as NoctusoftSmsRelayClient,
      new SmsConsentRepository(db),
      new CommunicationLogRepository(db)
    );
    return new MissingWorkEscalator(
      db,
      sender,
      new ShortLinkService({ database: db, webOrigin: WEB })
    );
  }

  const texts = (): string[] => relaySend.mock.calls.map((call) => call[1] as string);

  describe('rule 1: many newly missing in one react', () => {
    it('texts at 3 new, with a short link to its own record, recorded once', async () => {
      await missing('old-1', 'Old lab');
      expect(await reactFinds(3, FRI_10AM)).toBe(true);

      const tally = await escalator().sweep(FRI_10AM);

      expect(tally).toEqual({ sent: 1, held: 0, waiting: 0 });
      expect(relaySend).toHaveBeenCalledTimes(1);
      expect(relaySend.mock.calls[0]?.[0]).toBe(OWNER_PHONE);
      const body = texts()[0]!;
      expect(body).toMatch(
        /^Scholarmancy: Kit has 3 new missing \(4 total\)\. scholarmancy\.com\/s\/[0-9A-Za-z]{10} Reply STOP to opt out\.$/
      );
      expect(body.length).toBeLessThanOrEqual(160);
      const code = LINK_TEXT.exec(body)?.[1];
      const link = await db.collection('short_links').findOne({ code });
      expect(link).toMatchObject({
        recipientUserId: ownerId,
        kind: 'missing_summary',
        signIn: true,
      });
      const rows = await db.collection('communication_logs').find({}).toArray();
      expect(rows).toHaveLength(1);
      expect(link?.['targetPath']).toBe(`/dashboard/messages/${rows[0]?._id.toHexString()}`);
      expect(rows[0]).toMatchObject({
        recipientUserId: ownerId.toHexString(),
        channel: 'sms',
        kind: 'missing_summary',
        status: 'sent',
        studentIds: [childId.toHexString()],
      });
      expect(await db.collection('short_links').countDocuments()).toBe(1);

      // Nothing more on the next passes.
      await escalator().sweep(new Date(FRI_10AM.getTime() + 60_000));
      expect(relaySend).toHaveBeenCalledTimes(1);
    });

    it('does not text at 2 new', async () => {
      expect(await reactFinds(2, FRI_10AM)).toBe(false);

      expect(await escalator().sweep(FRI_10AM)).toEqual({ sent: 0, held: 0, waiting: 0 });
      expect(relaySend).not.toHaveBeenCalled();
      expect(await db.collection('missing_escalation_events').countDocuments()).toBe(0);
    });

    it('texts a person who keeps their texts for the digest, and the adult shared with the child by their own account', async () => {
      await db.collection('students').updateOne(
        { _id: childId },
        {
          $set: {
            ownerAlertPrefs: {
              receiveAlerts: true,
              alertChannels: ['email', 'sms'],
              delivery: 'digest',
            },
            sharedWith: [
              {
                userId: adultId.toHexString(),
                email: 'adult@example.com',
                role: 'parent',
                status: 'accepted',
                invitedAt: new Date(),
                acceptedAt: new Date(),
                receiveAlerts: true,
                alertChannels: ['email', 'push'],
                delivery: 'digest',
              },
            ],
          },
        }
      );
      // The other adult's own account decides: number, opt-in and the switch.
      await db.collection('users').insertOne(account(adultId, ADULT_PHONE, {}));
      await new SmsConsentRepository(db).recordOptIn({
        phoneE164: ADULT_PHONE,
        purpose: SCHOLARMANCY_SMS_PURPOSE,
        consentTextVersion: 'test',
        source: '/dashboard/settings',
      });
      await reactFinds(4, FRI_10AM);

      const tally = await escalator().sweep(FRI_10AM);

      expect(tally.sent).toBe(2);
      expect(relaySend.mock.calls.map((call) => call[0]).sort()).toEqual(
        [OWNER_PHONE, ADULT_PHONE].sort()
      );
      const rows = await db.collection('communication_logs').find({}).toArray();
      expect(rows.map((row) => row['recipientUserId']).sort()).toEqual(
        [ownerId.toHexString(), adultId.toHexString()].sort()
      );
    });

    it('does not text a person who turned texts off for the child', async () => {
      await db.collection('students').updateOne(
        { _id: childId },
        {
          $set: {
            ownerAlertPrefs: { receiveAlerts: true, alertChannels: ['email'], textsOff: true },
          },
        }
      );
      await reactFinds(3, FRI_10AM);

      await escalator().sweep(FRI_10AM);

      expect(relaySend).not.toHaveBeenCalled();
    });

    it('texts once per person and child a day, also when two workers sweep at once', async () => {
      await reactFinds(3, FRI_10AM);
      // A second react the same day finds more.
      await recordEscalationEvent(db, {
        studentId: childId.toHexString(),
        items: [1, 2, 3].map((n) => ({ externalId: `n-${n}`, title: `New work ${n}` })),
        at: new Date(FRI_10AM.getTime() + HOUR),
      });

      await Promise.all([escalator().sweep(FRI_10AM), escalator().sweep(FRI_10AM)]);
      await escalator().sweep(new Date(FRI_10AM.getTime() + 2 * HOUR));

      expect(relaySend).toHaveBeenCalledTimes(1);
      expect(await db.collection('communication_logs').countDocuments()).toBe(1);
      expect(await db.collection('missing_escalation_claims').countDocuments()).toBe(1);
    });

    it('holds in quiet hours and sends in the morning, within 16 hours only', async () => {
      // Friday 22:30 in Chicago.
      const night = new Date('2026-12-05T04:30:00.000Z');
      await reactFinds(3, night);

      expect(await escalator().sweep(night)).toEqual({ sent: 0, held: 1, waiting: 0 });
      expect(await escalator().sweep(new Date(night.getTime() + 3 * HOUR))).toMatchObject({
        sent: 0,
        held: 1,
      });
      expect(relaySend).not.toHaveBeenCalled();

      // Saturday 07:30: quiet hours are over.
      expect(await escalator().sweep(new Date('2026-12-05T13:30:00.000Z'))).toMatchObject({
        sent: 1,
      });
      expect(relaySend).toHaveBeenCalledTimes(1);
    });

    it('lets a night-old event go by after 16 hours', async () => {
      const night = new Date('2026-12-05T04:30:00.000Z');
      await reactFinds(3, night);

      await escalator().sweep(new Date(night.getTime() + 17 * HOUR));

      expect(relaySend).not.toHaveBeenCalled();
    });

    it('does not take the day from a send that failed, and tries again', async () => {
      await reactFinds(3, FRI_10AM);
      relaySend.mockRejectedValueOnce(new SmsRelayError(0));

      expect(await escalator().sweep(FRI_10AM)).toMatchObject({ sent: 0, waiting: 1 });
      expect(await db.collection('missing_escalation_claims').countDocuments()).toBe(0);

      expect(await escalator().sweep(new Date(FRI_10AM.getTime() + 16 * 60_000))).toMatchObject({
        sent: 1,
      });
    });

    it('leaves the daily summary as it is: the same work is counted there', async () => {
      await reactFinds(3, FRI_10AM);
      await escalator().sweep(FRI_10AM);
      expect(relaySend).toHaveBeenCalledTimes(1);

      // 16:00 Chicago the same day.
      const summaryTime = new Date('2026-12-04T22:00:00.000Z');
      const sender = new GuardedSmsSender(
        { send: relaySend } as unknown as NoctusoftSmsRelayClient,
        new SmsConsentRepository(db),
        new CommunicationLogRepository(db)
      );
      const tally = await new TextSummaryFlusher(db, sender, {
        links: new ShortLinkService({ database: db, webOrigin: WEB }),
      }).flush(summaryTime);

      expect(tally.sent).toBe(1);
      expect(texts()[1]).toMatch(/^Scholarmancy: Kit 3 missing/);
      // No second escalation that day either.
      await escalator().sweep(summaryTime);
      expect(relaySend).toHaveBeenCalledTimes(2);
    });
  });

  describe('rule 2: still missing after 2 school days', () => {
    it('counts school days: a Friday item escalates Tuesday, not Monday', async () => {
      await missing('f-1', 'Friday lab');
      await alertAt('f-1', 'Friday lab', FRI_10AM);

      expect(await escalator().sweep(MON_10AM)).toEqual({ sent: 0, held: 0, waiting: 0 });
      expect(relaySend).not.toHaveBeenCalled();

      expect(await escalator().sweep(TUE_10AM)).toMatchObject({ sent: 1 });
      expect(texts()[0]).toMatch(
        /^Scholarmancy: Kit has 1 still missing after 2 school days \(1 total\)\. scholarmancy\.com\/s\/[0-9A-Za-z]{10} Reply STOP to opt out\.$/
      );
      const rows = await db.collection('communication_logs').find({}).toArray();
      expect(rows[0]).toMatchObject({
        kind: 'missing_summary',
        studentIds: [childId.toHexString()],
      });
    });

    it('skips weekends: a weekend does not count, not even a Saturday text', async () => {
      await missing('f-1', 'Friday lab');
      await alertAt('f-1', 'Friday lab', FRI_10AM);

      await escalator().sweep(new Date(FRI_10AM.getTime() + 2 * DAY));
      await escalator().sweep(new Date(FRI_10AM.getTime() + 3 * DAY - 2 * HOUR));

      expect(relaySend).not.toHaveBeenCalled();
    });

    it("reads the day in the person's time zone", async () => {
      // Created Thursday 21:00 in Chicago, which is already Friday in UTC.
      const created = new Date('2026-12-04T03:00:00.000Z');
      await missing('t-1', 'Thursday lab');
      await alertAt('t-1', 'Thursday lab', created);

      // Monday morning in Chicago: Friday and Monday are 2 school days after Thursday.
      expect(await escalator().sweep(MON_10AM)).toMatchObject({ sent: 1 });
    });

    it('uses the days the person chose as school days', async () => {
      await db
        .collection('users')
        .updateOne(
          { _id: ownerId },
          { $set: { 'preferences.notifications.digestSchedule.schoolDays': ['mon', 'tue'] } }
        );
      await missing('f-1', 'Friday lab');
      await alertAt('f-1', 'Friday lab', FRI_10AM);

      // Only Monday and Tuesday count: Tuesday is the second.
      await escalator().sweep(MON_10AM);
      expect(relaySend).not.toHaveBeenCalled();
      await escalator().sweep(TUE_10AM);
      expect(relaySend).toHaveBeenCalledTimes(1);
    });

    it('does not text for work turned in since, or for a first sync backlog', async () => {
      // Turned in: no longer missing.
      await alertAt('gone', 'Done lab', FRI_10AM);
      // A source's first sync only records what was already there.
      await missing('base', 'Backlog');
      await alertAt('base', 'Backlog', FRI_10AM, true);

      await escalator().sweep(TUE_10AM);

      expect(relaySend).not.toHaveBeenCalled();
    });

    it('texts once a day however often it looks, and again the next school day', async () => {
      await missing('f-1', 'Friday lab');
      await alertAt('f-1', 'Friday lab', FRI_10AM);

      await Promise.all([escalator().sweep(TUE_10AM), escalator().sweep(TUE_10AM)]);
      await escalator().sweep(new Date(TUE_10AM.getTime() + 3 * HOUR));
      expect(relaySend).toHaveBeenCalledTimes(1);

      await escalator().sweep(new Date(TUE_10AM.getTime() + DAY));
      expect(relaySend).toHaveBeenCalledTimes(2);
    });

    it('does not double with rule 1 the same day', async () => {
      await missing('f-1', 'Friday lab');
      await alertAt('f-1', 'Friday lab', FRI_10AM);
      await reactFinds(3, TUE_10AM);

      await escalator().sweep(TUE_10AM);

      expect(relaySend).toHaveBeenCalledTimes(1);
      expect(texts()[0]).toContain('3 new missing');
    });

    it('holds in quiet hours', async () => {
      await missing('f-1', 'Friday lab');
      await alertAt('f-1', 'Friday lab', FRI_10AM);
      // Tuesday 23:00 in Chicago.
      const night = new Date('2026-12-09T05:00:00.000Z');

      expect(await escalator().sweep(night)).toMatchObject({ sent: 0 });
      expect(relaySend).not.toHaveBeenCalled();
    });
  });

  it('keeps its claims in the repository, one per person, child and day', async () => {
    const repo = new MissingEscalationRepository(db);
    const now = new Date();
    expect(await repo.claimDay('u', 's', '2026-12-04', now)).toBe(true);
    expect(await repo.claimDay('u', 's', '2026-12-04', now)).toBe(false);
    expect(await repo.claimDay('u', 's', '2026-12-05', now)).toBe(true);
    await repo.releaseDay('u', 's', '2026-12-04');
    expect(await repo.claimDay('u', 's', '2026-12-04', now)).toBe(true);
  });
});
