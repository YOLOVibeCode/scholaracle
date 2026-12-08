import { MongoClient, type Db } from 'mongodb';
import {
  NOTIFICATION_DECISION_TTL_DAYS,
  NotificationDecisionRepository,
  type INotificationDecision,
} from './NotificationDecisionRepository';

function decision(overrides: Partial<INotificationDecision> = {}): INotificationDecision {
  return {
    studentId: 'student-a',
    alertType: 'missing_assignment',
    severity: 'warning',
    recipientKind: 'parent',
    recipientUserId: 'adult-1',
    channel: 'email',
    outcome: 'queued',
    reason: 'sent',
    at: new Date('2026-12-07T15:00:00.000Z'),
    ...overrides,
  };
}

describe('NotificationDecisionRepository', () => {
  let client: MongoClient;
  let database: Db;
  let repo: NotificationDecisionRepository;

  beforeAll(async () => {
    client = new MongoClient(process.env['MONGODB_URI'] ?? 'mongodb://localhost:27017');
    await client.connect();
    database = client.db('scholaracle_test_notification_decisions');
    repo = new NotificationDecisionRepository(database);
  });

  afterAll(async () => {
    await database.dropDatabase();
    await client.close();
  });

  beforeEach(async () => {
    await database.collection('notification_decisions').deleteMany({});
  });

  it('lists one child’s decisions newest first, inside the window', async () => {
    await repo.record(decision({ channel: 'email', at: new Date('2026-12-07T15:00:00.000Z') }));
    await repo.record(decision({ channel: 'sms', at: new Date('2026-12-07T16:00:00.000Z') }));
    await repo.record(decision({ channel: 'push', at: new Date('2026-11-01T16:00:00.000Z') }));
    await repo.record(decision({ studentId: 'student-b', channel: 'email' }));

    const rows = await repo.listForStudent('student-a', new Date('2026-12-01T00:00:00.000Z'));

    expect(rows.map((r) => r.channel)).toEqual(['sms', 'email']);
  });

  it('keeps a decision for 60 days and does not return its bookkeeping field', async () => {
    const at = new Date('2026-12-07T15:00:00.000Z');
    await repo.record(decision({ at, until: new Date('2026-12-08T13:00:00.000Z') }));

    const stored = await database.collection('notification_decisions').findOne({});
    expect(stored?.['expiresAt']).toEqual(
      new Date(at.getTime() + NOTIFICATION_DECISION_TTL_DAYS * 24 * 60 * 60 * 1000)
    );
    const [row] = await repo.listForStudent('student-a', new Date('2026-12-01T00:00:00.000Z'));
    expect(row).toMatchObject({ outcome: 'queued', until: new Date('2026-12-08T13:00:00.000Z') });
    expect(row).not.toHaveProperty('expiresAt');
    expect(row).not.toHaveProperty('_id');
  });
});
