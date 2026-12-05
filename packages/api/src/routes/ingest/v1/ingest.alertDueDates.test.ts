/**
 * Alerts made after a sync, for work whose portal gives a date with no time of day
 * (Aeries, Skyward). That date is due at the end of the day in the family's zone, so on the
 * day itself the work is "due soon", not past due, and a missing alert does not call it a
 * day overdue until the next day.
 */

import { MongoClient, ObjectId, type Db } from 'mongodb';
import { AlertType } from '@scholaracle/contracts';
import { generateAlertsFromIngestedAssignments } from './ingest';

/** Friday 4 December 2026, 7 pm in Chicago. */
const SEVEN_PM_DUE_DAY = new Date('2026-12-05T01:00:00.000Z');
/** Saturday 5 December 2026, 00:30 in Chicago. */
const HALF_PAST_MIDNIGHT_NEXT_DAY = new Date('2026-12-05T06:30:00.000Z');

describe('alerts after a sync — due dates with no time of day', () => {
  let client: MongoClient;
  let db: Db;
  const userId = new ObjectId();

  beforeAll(async () => {
    client = new MongoClient(process.env['MONGODB_URI'] ?? 'mongodb://localhost:27017');
    await client.connect();
    db = client.db(`ingest_alert_due_dates_${process.pid}`);
  });

  afterAll(async () => {
    await db.dropDatabase();
    await client.close();
  });

  beforeEach(async () => {
    await db.dropDatabase();
    await db.collection('users').insertOne({
      _id: userId,
      email: 'parent@example.test',
      name: 'Pat Example',
      passwordHash: 'not-a-real-hash',
      timezone: 'America/Chicago',
      createdAt: new Date('2026-08-01T00:00:00.000Z'),
      updatedAt: new Date('2026-08-01T00:00:00.000Z'),
    });
  });

  async function synced(
    externalId: string,
    record: Record<string, unknown>,
    provider = 'skyward'
  ): Promise<void> {
    await db.collection('slc_assignments').insertOne({
      userId: userId.toString(),
      provider,
      adapterId: provider,
      externalId,
      studentExternalId: 'kid-1',
      courseExternalId: 'course-1',
      deletedAt: null,
      observedAt: '2026-12-04T12:00:00.000Z',
      record: { title: `Title ${externalId}`, ...record },
    });
  }

  async function alertsAt(now: Date): Promise<Map<string, { type: string; daysAgo?: unknown }>> {
    await db.collection('alerts').deleteMany({});
    await generateAlertsFromIngestedAssignments({ database: db, userId: userId.toString(), now });
    const rows = await db.collection('alerts').find({}).toArray();
    return new Map(
      rows.map((row) => {
        const data = row['relatedData'] as { externalId: string; daysAgo?: unknown };
        return [data.externalId, { type: row['type'] as string, daysAgo: data.daysAgo }];
      })
    );
  }

  it('reminds about open work due today at 7 pm, and not once the day is over', async () => {
    await synced('open-friday', { status: 'not_started', dueAt: '2026-12-04' });
    await synced('open-friday-text', { status: 'not_started', dueAt: '12/04/2026' }, 'aeries');

    const evening = await alertsAt(SEVEN_PM_DUE_DAY);
    expect(evening.get('open-friday')?.type).toBe(AlertType.DEADLINE);
    expect(evening.get('open-friday-text')?.type).toBe(AlertType.DEADLINE);

    const afterMidnight = await alertsAt(HALF_PAST_MIDNIGHT_NEXT_DAY);
    expect(afterMidnight.has('open-friday')).toBe(false);
    expect(afterMidnight.has('open-friday-text')).toBe(false);
  });

  it('counts days overdue on the family calendar: none at 7 pm on the day, one at 00:30', async () => {
    await synced('missing-friday', { status: 'missing', dueAt: '2026-12-04' });

    expect((await alertsAt(SEVEN_PM_DUE_DAY)).get('missing-friday')).toEqual({
      type: AlertType.MISSING_ASSIGNMENT,
      daysAgo: 0,
    });
    expect((await alertsAt(HALF_PAST_MIDNIGHT_NEXT_DAY)).get('missing-friday')).toEqual({
      type: AlertType.MISSING_ASSIGNMENT,
      daysAgo: 1,
    });
  });

  it('still alerts on missing work from earlier in the term, in either date form', async () => {
    await synced('missing-monday', { status: 'missing', dueAt: '2026-11-30' });
    await synced('missing-monday-text', { status: 'missing', dueAt: '11/30/2026' }, 'aeries');
    await synced('missing-last-term', { status: 'missing', dueAt: '2026-05-01' });

    const alerts = await alertsAt(SEVEN_PM_DUE_DAY);
    expect(alerts.get('missing-monday')).toEqual({
      type: AlertType.MISSING_ASSIGNMENT,
      daysAgo: 4,
    });
    expect(alerts.get('missing-monday-text')).toEqual({
      type: AlertType.MISSING_ASSIGNMENT,
      daysAgo: 4,
    });
    expect(alerts.has('missing-last-term')).toBe(false);
  });

  it('leaves work with a real time alone, midnight UTC from an LMS included', async () => {
    // Canvas: due 6 pm Thursday in Chicago. Past due by Friday evening; not due soon.
    await synced(
      'canvas-midnight',
      { status: 'not_started', dueAt: '2026-12-04T00:00:00.000Z' },
      'canvas'
    );
    // Canvas: due 9 pm Friday in Chicago. Still due soon at 7 pm.
    await synced(
      'canvas-evening',
      { status: 'not_started', dueAt: '2026-12-05T03:00:00.000Z' },
      'canvas'
    );

    const alerts = await alertsAt(SEVEN_PM_DUE_DAY);
    expect(alerts.has('canvas-midnight')).toBe(false);
    expect(alerts.get('canvas-evening')?.type).toBe(AlertType.DEADLINE);
  });
});
