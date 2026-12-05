/**
 * The 7 am email's lists, for work whose portal gives a date with no time of day (Aeries,
 * Skyward). Such a date is due at the end of that day in the family's zone, so work due today
 * is coming up, not missing, until the day is over.
 */

import { MongoClient, type Db } from 'mongodb';
import { fetchGlanceData, type IGlanceChild } from './glance-data-fetcher';

const OWNER = 'owner-glance-due-dates';

/** Friday 4 December 2026 in Chicago: 7 am, 7 pm, and 00:30 the next morning. */
const SEVEN_AM = new Date('2026-12-04T13:00:00.000Z');
const SEVEN_PM = new Date('2026-12-05T01:00:00.000Z');
const HALF_PAST_MIDNIGHT_NEXT_DAY = new Date('2026-12-05T06:30:00.000Z');

describe('fetchGlanceData — due dates with no time of day', () => {
  let client: MongoClient;
  let db: Db;
  const child: IGlanceChild = {
    id: 'kid-db-id',
    name: 'Robin Example',
    rows: [{ userId: OWNER, studentExternalId: 'kid-1' }],
    timeZone: 'America/Chicago',
    ownerUserId: OWNER,
  };

  beforeAll(async () => {
    client = new MongoClient(process.env['MONGODB_URI'] ?? 'mongodb://localhost:27017');
    await client.connect();
    db = client.db(`glance_due_dates_${process.pid}`);
  });

  afterAll(async () => {
    await db.dropDatabase();
    await client.close();
  });

  beforeEach(async () => {
    await db.dropDatabase();
    const row = (externalId: string, provider: string, record: Record<string, unknown>) => ({
      userId: OWNER,
      studentExternalId: 'kid-1',
      provider,
      externalId,
      courseExternalId: 'course-1',
      deletedAt: null,
      record: { title: externalId, ...record },
    });
    await db.collection('slc_assignments').insertMany([
      row('Lab sheet due Friday', 'skyward', { status: 'not_started', dueAt: '2026-12-04' }),
      row('Reading log due Friday', 'aeries', { status: 'not_started', dueAt: '12/04/2026' }),
      // Canvas, due 11:59 pm Wednesday in Chicago: missing all of Friday.
      row('Quiz due Wednesday', 'canvas', {
        status: 'not_started',
        dueAt: '2026-12-03T05:59:00.000Z',
      }),
    ]);
  });

  async function listsAt(now: Date): Promise<{ missing: string[]; upcoming: string[] }> {
    const data = await fetchGlanceData(db, child, 'http://dashboard.example', now);
    return {
      missing: data.missingAssignments.map((a) => a.title).sort(),
      upcoming: data.upcomingDeadlines.map((a) => a.title).sort(),
    };
  }

  it.each([
    ['7 am', SEVEN_AM],
    ['7 pm', SEVEN_PM],
  ])('lists work due today as coming up, not missing, at %s on the day', async (_label, now) => {
    expect(await listsAt(now)).toEqual({
      missing: ['Quiz due Wednesday'],
      upcoming: ['Lab sheet due Friday', 'Reading log due Friday'],
    });
  });

  it('lists it as missing at 00:30 the next day', async () => {
    expect(await listsAt(HALF_PAST_MIDNIGHT_NEXT_DAY)).toEqual({
      missing: ['Lab sheet due Friday', 'Quiz due Wednesday', 'Reading log due Friday'],
      upcoming: [],
    });
  });

  it('dates it 11:59 pm on the day in the family zone', async () => {
    const data = await fetchGlanceData(db, child, 'http://dashboard.example', SEVEN_AM);
    const lab = data.upcomingDeadlines.find((a) => a.title === 'Lab sheet due Friday');
    expect(lab?.dueAt.toISOString()).toBe('2026-12-05T05:59:00.000Z');
  });
});
