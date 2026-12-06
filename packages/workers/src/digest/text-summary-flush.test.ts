/**
 * The daily text summary, run against a real (in-memory) database with the real gate, short
 * links and message records. Only the relay is faked, so no text leaves the machine.
 */

import { MongoMemoryServer } from 'mongodb-memory-server';
import { MongoClient, ObjectId, type Db } from 'mongodb';
import { SCHOLARMANCY_SMS_PURPOSE } from '@scholaracle/contracts';
import {
  CommunicationLogRepository,
  ShortLinkService,
  SmsConsentRepository,
  SmsDigestPendingRepository,
} from '@scholaracle/database';
import { GuardedSmsSender, SmsRelayError, type NoctusoftSmsRelayClient } from '@scholaracle/agents';
import { logger } from '../logger';
import {
  SMS_DIGEST_MAX_AGE_MS,
  TEXT_SUMMARY_RETRY_WAIT_MS,
  TextSummaryFlusher,
} from './text-summary-flush';

/** Friday 4 Dec 2026, 16:00 in Chicago. */
const FRI_4PM = new Date('2026-12-04T22:00:00.000Z');
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const PHONE = '+15125550100';
const WEB = 'https://scholarmancy.com';
const LINK_TEXT = /scholarmancy\.com\/s\/([0-9A-Za-z]{10}) Reply STOP to opt out\.$/;

describe('the daily text summary', () => {
  let mongo: MongoMemoryServer;
  let client: MongoClient;
  let db: Db;
  let relaySend: jest.Mock;
  let ownerId: ObjectId;
  let childId: ObjectId;

  beforeAll(async () => {
    mongo = await MongoMemoryServer.create();
    client = new MongoClient(mongo.getUri());
    await client.connect();
    db = client.db('text_summary_flush_test');
    // As in production (database/src/indexes.ts): one row per person.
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
      'slc_assignments',
      'alerts',
    ]) {
      await db.collection(name).deleteMany({});
    }
    jest.spyOn(logger, 'info').mockImplementation(() => undefined);
    jest.spyOn(logger, 'warn').mockImplementation(() => undefined);
    relaySend = jest.fn().mockResolvedValue({ messageSid: 'SM-summary' });
    ownerId = new ObjectId();
    childId = new ObjectId();
    await db.collection('users').insertOne({
      _id: ownerId,
      email: 'owner@example.com',
      passwordHash: 'x',
      name: 'A Parent',
      role: 'parent',
      phone: PHONE,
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
    });
    await db.collection('students').insertOne({
      _id: childId,
      userId: ownerId,
      name: 'Kit Example',
      dataSources: [],
      sharedWith: [],
    });
    await new SmsConsentRepository(db).recordOptIn({
      phoneE164: PHONE,
      purpose: SCHOLARMANCY_SMS_PURPOSE,
      consentTextVersion: 'test',
      source: '/register',
    });
    await missing('k-1', 'Lab report', '2026-12-02T18:00:00.000Z');
    await missing('k-2', 'Cell diagram', '2026-11-20T18:00:00.000Z');
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  async function missing(externalId: string, title: string, dueAt: string): Promise<void> {
    await db.collection('slc_assignments').insertOne({
      userId: ownerId.toHexString(),
      studentId: childId.toHexString(),
      provider: 'canvas',
      adapterId: 'com.canvas.test',
      courseExternalId: 'course-bio',
      externalId,
      observedAt: FRI_4PM,
      deletedAt: null,
      record: { title, status: 'missing', dueAt },
    });
  }

  async function newAlert(
    externalId: string,
    title: string,
    dueAt: string,
    at: Date
  ): Promise<void> {
    await db.collection('alerts').insertOne({
      userId: ownerId.toHexString(),
      studentId: childId.toHexString(),
      type: 'missing_assignment',
      severity: 'critical',
      createdAt: at,
      relatedData: { externalId, title, dueAt },
    });
  }

  async function settings(notifications: Record<string, unknown>): Promise<void> {
    const set: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(notifications)) {
      set[`preferences.notifications.${key}`] = value;
    }
    await db.collection('users').updateOne({ _id: ownerId }, { $set: set });
  }

  function flusher(): TextSummaryFlusher {
    const sender = new GuardedSmsSender(
      { send: relaySend } as unknown as NoctusoftSmsRelayClient,
      new SmsConsentRepository(db),
      new CommunicationLogRepository(db)
    );
    return new TextSummaryFlusher(db, sender, {
      links: new ShortLinkService({ database: db, webOrigin: WEB }),
    });
  }

  const texts = (): string[] => relaySend.mock.calls.map((call) => call[1] as string);

  it('texts what is missing at the person’s time, linked to its own record, recorded once', async () => {
    await newAlert(
      'k-1',
      'Lab report',
      '2026-12-02T18:00:00.000Z',
      new Date(FRI_4PM.getTime() - HOUR)
    );

    const tally = await flusher().flush(FRI_4PM);

    expect(tally).toEqual({ sent: 1, nothing: 0, dropped: 0, waiting: 0 });
    expect(relaySend).toHaveBeenCalledTimes(1);
    expect(relaySend.mock.calls[0]?.[0]).toBe(PHONE);
    const body = texts()[0]!;
    expect(body).toMatch(
      /^Scholarmancy: Kit 2 missing \(1 new\)\. scholarmancy\.com\/s\/[0-9A-Za-z]{10} Reply STOP to opt out\.$/
    );
    expect(body.length).toBeLessThanOrEqual(160);

    // The link signs the person in and opens the text's own record.
    const code = LINK_TEXT.exec(body)?.[1];
    const link = await db.collection('short_links').findOne({ code });
    expect(link).toMatchObject({ recipientUserId: ownerId, kind: 'text_summary', signIn: true });
    const rows = await db.collection('communication_logs').find({}).toArray();
    expect(rows).toHaveLength(1);
    expect(link?.['targetPath']).toBe(`/dashboard/messages/${rows[0]?._id.toHexString()}`);
    expect(rows[0]).toMatchObject({
      recipientUserId: ownerId.toHexString(),
      channel: 'sms',
      kind: 'text_summary',
      status: 'sent',
      studentIds: [childId.toHexString()],
      // The link's code signs the person in once: the record keeps the text without it.
      content: body.replace(/\/s\/[0-9A-Za-z]{10}/, '/s/redacted'),
      templateName: 'sms_text_summary',
    });
    expect(rows[0]?.['summary']).toMatchObject({
      generatedAt: FRI_4PM.toISOString(),
      children: [
        {
          studentId: childId.toHexString(),
          name: 'Kit',
          missingTotal: 2,
          missingNew: 1,
          items: [
            { title: 'Lab report', isNew: true },
            { title: 'Cell diagram', isNew: false },
          ],
        },
      ],
    });
  });

  it('texts a person once a school day, also after a restart', async () => {
    const first = flusher();
    await first.flush(FRI_4PM);
    await first.flush(new Date(FRI_4PM.getTime() + MINUTE));
    await flusher().flush(new Date(FRI_4PM.getTime() + 2 * HOUR));
    // Saturday and Sunday are not school days.
    await flusher().flush(new Date(FRI_4PM.getTime() + DAY));
    await flusher().flush(new Date(FRI_4PM.getTime() + 2 * DAY));

    expect(relaySend).toHaveBeenCalledTimes(1);

    // Monday at 16:00 the next one goes, and "new" counts from Friday's.
    await newAlert(
      'k-1',
      'Lab report',
      '2026-12-02T18:00:00.000Z',
      new Date(FRI_4PM.getTime() - HOUR)
    );
    await missing('k-3', 'Map quiz', '2026-12-07T15:00:00.000Z');
    await newAlert(
      'k-3',
      'Map quiz',
      '2026-12-07T15:00:00.000Z',
      new Date(FRI_4PM.getTime() + 3 * DAY - HOUR)
    );
    await flusher().flush(new Date(FRI_4PM.getTime() + 3 * DAY));

    expect(texts()[1]).toMatch(/^Scholarmancy: Kit 3 missing \(1 new\)\. /);
  });

  it('texts once when two workers run at the same moment (a deploy overlaps them)', async () => {
    await Promise.all([flusher().flush(FRI_4PM), flusher().flush(FRI_4PM)]);

    expect(relaySend).toHaveBeenCalledTimes(1);
  });

  it('waits for the person’s time, and follows the one they picked', async () => {
    await settings({ textSummaryTime: '17:30' });

    expect(await flusher().flush(FRI_4PM)).toEqual({ sent: 0, nothing: 0, dropped: 0, waiting: 0 });
    await flusher().flush(new Date(FRI_4PM.getTime() + 90 * MINUTE));

    expect(relaySend).toHaveBeenCalledTimes(1);
  });

  it('never texts in quiet hours, and sends when they end', async () => {
    await settings({
      textSummaryTime: '21:30',
      quietHours: { enabled: true, start: '21:00', end: '07:00', criticalOverride: true },
    });
    const at930pm = new Date('2026-12-05T03:30:00.000Z');
    const sat7am = new Date('2026-12-05T13:00:00.000Z');

    await flusher().flush(at930pm);
    await flusher().flush(new Date(sat7am.getTime() - MINUTE));
    expect(relaySend).not.toHaveBeenCalled();

    await flusher().flush(sat7am);
    expect(relaySend).toHaveBeenCalledTimes(1);
    expect(await db.collection('text_summary_state').findOne({})).toMatchObject({
      lastSlot: '2026-12-04',
    });
  });

  it('sends nothing when nothing is missing, and makes no link', async () => {
    await db
      .collection('slc_assignments')
      .updateMany({}, { $set: { 'record.status': 'submitted' } });

    expect(await flusher().flush(FRI_4PM)).toEqual({ sent: 0, nothing: 1, dropped: 0, waiting: 0 });
    expect(relaySend).not.toHaveBeenCalled();
    expect(await db.collection('short_links').countDocuments({})).toBe(0);
    expect(await db.collection('communication_logs').countDocuments({})).toBe(0);
  });

  it('clears the texts that waited for it, keeping one queued after it was made', async () => {
    const pending = new SmsDigestPendingRepository(db);
    const add = (createdAt: Date): Promise<void> =>
      pending.add({
        userId: ownerId.toHexString(),
        phone: PHONE,
        subject: 's',
        body: 'b',
        createdAt,
      });
    await add(new Date(FRI_4PM.getTime() - 3 * HOUR));
    await add(new Date(FRI_4PM.getTime() - HOUR));
    await add(new Date(FRI_4PM.getTime() + MINUTE));

    await flusher().flush(FRI_4PM);

    expect(await pending.findByUserId(ownerId.toHexString())).toHaveLength(1);
  });

  it('drops texts that waited more than a week, for anyone', async () => {
    // Late morning: nobody's summary is due.
    const morning = new Date(FRI_4PM.getTime() - 5 * HOUR);
    const pending = new SmsDigestPendingRepository(db);
    const add = (createdAt: Date): Promise<void> =>
      pending.add({
        userId: 'someone-else',
        phone: '+15125550199',
        subject: 's',
        body: 'b',
        createdAt,
      });
    await add(new Date(morning.getTime() - SMS_DIGEST_MAX_AGE_MS - MINUTE));
    await add(new Date(morning.getTime() - SMS_DIGEST_MAX_AGE_MS + MINUTE));

    await flusher().flush(morning);

    expect(await db.collection('sms_digest_pending').countDocuments({})).toBe(1);
    expect(relaySend).not.toHaveBeenCalled();
  });

  it('tries again later when the relay could not be reached, and records nothing meanwhile', async () => {
    relaySend.mockRejectedValueOnce(new SmsRelayError(0));
    const summaries = flusher();

    expect(await summaries.flush(FRI_4PM)).toEqual({ sent: 0, nothing: 0, dropped: 0, waiting: 1 });
    expect(await db.collection('communication_logs').countDocuments({})).toBe(0);
    await summaries.flush(new Date(FRI_4PM.getTime() + MINUTE));
    expect(relaySend).toHaveBeenCalledTimes(1);

    expect(await summaries.flush(new Date(FRI_4PM.getTime() + TEXT_SUMMARY_RETRY_WAIT_MS))).toEqual(
      { sent: 1, nothing: 0, dropped: 0, waiting: 0 }
    );
    expect(await db.collection('communication_logs').countDocuments({})).toBe(1);
  });

  it('gives up for the day on a number that cannot be texted, and clears what waited', async () => {
    await db.collection('sms_consents').deleteMany({});
    await new SmsDigestPendingRepository(db).add({
      userId: ownerId.toHexString(),
      phone: PHONE,
      subject: 's',
      body: 'b',
      createdAt: new Date(FRI_4PM.getTime() - HOUR),
    });

    // The resolver finds no number it may text: no child is texted to this person.
    expect(await flusher().flush(FRI_4PM)).toEqual({ sent: 0, nothing: 1, dropped: 0, waiting: 0 });
    expect(relaySend).not.toHaveBeenCalled();
    expect(await db.collection('sms_digest_pending').countDocuments({})).toBe(0);
  });

  it('drops the day’s summary when the relay says the number opted out', async () => {
    relaySend.mockRejectedValueOnce(new SmsRelayError(400, 21610));
    const summaries = flusher();

    expect(await summaries.flush(FRI_4PM)).toEqual({ sent: 0, nothing: 0, dropped: 1, waiting: 0 });
    await summaries.flush(new Date(FRI_4PM.getTime() + TEXT_SUMMARY_RETRY_WAIT_MS));

    expect(relaySend).toHaveBeenCalledTimes(1);
    // The gate kept the one row, as failed, under the id its link would have opened.
    const rows = await db.collection('communication_logs').find({}).toArray();
    expect(rows.map((row) => [row['status'], row['kind']])).toEqual([['failed', 'text_summary']]);
  });
});
