import { MongoClient, type Db } from 'mongodb';
import { TextSummaryStateRepository } from './TextSummaryStateRepository';

describe('TextSummaryStateRepository', () => {
  let client: MongoClient;
  let database: Db;
  let repository: TextSummaryStateRepository;

  beforeAll(async () => {
    client = new MongoClient(process.env['MONGODB_URI'] ?? 'mongodb://localhost:27017');
    await client.connect();
    database = client.db('scholaracle_test_text_summary_state');
    repository = new TextSummaryStateRepository(database);
    // As in production (database/src/indexes.ts): one row per person.
    await database.collection('text_summary_state').createIndex({ userId: 1 }, { unique: true });
  });

  afterAll(async () => {
    await database.dropDatabase();
    await client.close();
  });

  beforeEach(async () => {
    await database.collection('text_summary_state').deleteMany({});
  });

  it('has nothing for a person whose summary never went', async () => {
    expect(await repository.findByUserId('person-1')).toBeNull();
    expect(await repository.findByUserIds(['person-1'])).toEqual(new Map());
  });

  it('keeps the day dealt with, and when the last summary went out', async () => {
    const sentAt = new Date('2026-12-03T22:00:00.000Z');
    await repository.markSlot('person-1', '2026-12-03', sentAt);
    // A day with nothing to send moves the day on but keeps when the last one went.
    await repository.markSlot('person-1', '2026-12-04');

    expect(await repository.findByUserId('person-1')).toMatchObject({
      userId: 'person-1',
      lastSlot: '2026-12-04',
      lastTextSummaryAt: sentAt,
    });
    expect(await database.collection('text_summary_state').countDocuments({})).toBe(1);
  });

  it('reads several people at once', async () => {
    await repository.markSlot('person-1', '2026-12-04');
    await repository.markSlot('person-2', '2026-12-03');

    const states = await repository.findByUserIds(['person-1', 'person-2', 'person-3']);

    expect([...states.keys()].sort()).toEqual(['person-1', 'person-2']);
    expect(states.get('person-2')?.lastSlot).toBe('2026-12-03');
  });
  it('lets exactly one caller claim a day, and none once the day is dealt with', async () => {
    const now = new Date('2026-12-04T22:00:00.000Z');
    const answers = await Promise.all(
      Array.from({ length: 10 }, () => repository.claimSlot('person-1', '2026-12-04', now))
    );
    expect(answers.filter(Boolean)).toHaveLength(1);

    await repository.markSlot('person-1', '2026-12-04', now);
    expect(await repository.claimSlot('person-1', '2026-12-04', now)).toBe(false);
    // The next school day can be claimed again.
    expect(await repository.claimSlot('person-1', '2026-12-07', now)).toBe(true);
  });

  it('gives a day back after a failed send, so the next attempt can take it', async () => {
    const now = new Date('2026-12-04T22:00:00.000Z');
    expect(await repository.claimSlot('person-2', '2026-12-04', now)).toBe(true);
    expect(await repository.claimSlot('person-2', '2026-12-04', now)).toBe(false);

    await repository.releaseSlot('person-2', '2026-12-04');

    expect(await repository.claimSlot('person-2', '2026-12-04', now)).toBe(true);
  });
});
