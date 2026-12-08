import request from 'supertest';
import express, { type Express } from 'express';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { MongoClient, ObjectId, type Db } from 'mongodb';
import jwt from 'jsonwebtoken';
import { ConnectorTokenService } from '@scholaracle/auth';
import { createDiagnosticsRouter } from './diagnostics';
import { createTestAdmin } from '../../../test-utils/admin-test-helper';

const JWT_SECRET = 'diagnostics-test-secret';

describe('Admin diagnostics routes', () => {
  let mongod: MongoMemoryServer;
  let client: MongoClient;
  let database: Db;
  let app: Express;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    client = new MongoClient(mongod.getUri());
    await client.connect();
    database = client.db('diagnostics');
    app = express();
    app.use(express.json());
    app.use('/api/admin/diagnostics', createDiagnosticsRouter({ database, jwtSecret: JWT_SECRET }));
  });

  afterAll(async () => {
    await client.close();
    await mongod.stop();
  });

  it('rejects requests without a token', async () => {
    const res = await request(app).get('/api/admin/diagnostics/student-data/abc123');
    expect(res.status).toBe(401);
  });

  it('rejects a parent session token', async () => {
    const parentToken = jwt.sign(
      { userId: 'user-1', email: 'p@example.com', role: 'parent' },
      JWT_SECRET
    );
    const res = await request(app)
      .post('/api/admin/diagnostics/flush-digests')
      .set('Authorization', `Bearer ${parentToken}`)
      .send({ userId: 'user-1' });
    expect(res.status).toBe(401);
  });

  it('rejects a connector token', async () => {
    const connectorToken = new ConnectorTokenService(JWT_SECRET).createToken(
      'user-1',
      'jti-1',
      'diag-device'
    );
    const res = await request(app)
      .get('/api/admin/diagnostics/student-data/abc123')
      .set('Authorization', `Bearer ${connectorToken}`);
    expect(res.status).toBe(401);
  });
  describe('GET /explain-missing/:studentId', () => {
    let adminToken: string;

    beforeAll(async () => {
      await database.collection('admin_users').deleteMany({});
      ({ token: adminToken } = await createTestAdmin(database, JWT_SECRET, {
        email: 'explain-admin@test.com',
        password: 'TestPass123!',
        name: 'Explain Admin',
        role: 'admin',
      }));
    });

    it('rejects a request without a token', async () => {
      const res = await request(app).get(
        '/api/admin/diagnostics/explain-missing/64b000000000000000000001'
      );
      expect(res.status).toBe(401);
    });

    it('rejects an id that is not a student id', async () => {
      const res = await request(app)
        .get('/api/admin/diagnostics/explain-missing/not-an-id')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(res.status).toBe(400);
    });

    it('reports a child that does not exist', async () => {
      const res = await request(app)
        .get('/api/admin/diagnostics/explain-missing/64b000000000000000000001')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(res.status).toBe(404);
    });

    it('explains a child’s missing work, row by row', async () => {
      const ownerId = new ObjectId();
      const studentId = new ObjectId();
      await database.collection('students').insertOne({
        _id: studentId,
        userId: ownerId,
        name: 'Test Child',
        studentId: 'stu-explain',
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      await database.collection('slc_assignments').insertMany([
        {
          userId: ownerId.toString(),
          provider: 'canvas',
          adapterId: 'com.canvas.test',
          studentExternalId: 'stu-explain',
          studentId: studentId.toString(),
          courseExternalId: 'c1',
          externalId: 'a-1',
          observedAt: new Date(),
          deletedAt: null,
          record: { title: 'Lab report', status: 'missing', dueAt: '2026-12-01T18:00:00.000Z' },
        },
        {
          userId: ownerId.toString(),
          provider: 'canvas',
          adapterId: 'com.canvas.test',
          studentExternalId: 'stu-explain',
          studentId: studentId.toString(),
          courseExternalId: 'c1',
          externalId: 'a-2',
          observedAt: new Date(),
          deletedAt: null,
          record: { title: 'Quiz', status: 'graded' },
        },
      ]);

      const res = await request(app)
        .get(`/api/admin/diagnostics/explain-missing/${studentId.toString()}`)
        .set('Authorization', `Bearer ${adminToken}`);

      expect(res.status).toBe(200);
      expect(res.body.explanation).toMatchObject({
        markedMissing: 1,
        counted: 1,
        statusCounts: { missing: 1, graded: 1 },
        byVerdict: { counts: 1 },
      });
      expect(res.body.explanation.rows[0]).toMatchObject({
        title: 'Lab report',
        verdict: 'counts',
      });
    });
  });
  describe('GET /ingest-runs/:studentId', () => {
    let adminToken: string;

    beforeAll(async () => {
      ({ token: adminToken } = await createTestAdmin(database, JWT_SECRET, {
        email: 'runs-admin@test.com',
        password: 'TestPass123!',
        name: 'Runs Admin',
        role: 'admin',
      }));
    });

    it('rejects a request without a token', async () => {
      const res = await request(app).get(
        '/api/admin/diagnostics/ingest-runs/64b000000000000000000001'
      );
      expect(res.status).toBe(401);
    });

    it('lists a child’s runs newest first, with a failed run’s context', async () => {
      const studentId = new ObjectId();
      await database.collection('students').insertOne({
        _id: studentId,
        userId: new ObjectId(),
        name: 'Runs Child',
        dataSources: [{ id: 'src-runs-1' }],
      });
      await database.collection('slc_runs').insertMany([
        {
          userId: 'owner',
          sourceId: 'src-runs-1',
          runId: 'run-old',
          status: 'committed',
          startedAt: new Date('2026-12-01T10:00:00Z'),
          opCount: 12,
        },
        {
          userId: 'owner',
          sourceId: 'src-runs-1',
          runId: 'run-new',
          status: 'failed',
          startedAt: new Date('2026-12-02T10:00:00Z'),
          error: 'ZERO_ROWS',
          failureContext: { stage: 'zero-rows', lastPhase: 'validating', platform: 'android' },
        },
        // Another child's source is not listed.
        {
          userId: 'owner',
          sourceId: 'src-other',
          runId: 'run-other',
          status: 'committed',
          startedAt: new Date('2026-12-03T10:00:00Z'),
        },
      ]);

      const res = await request(app)
        .get(`/api/admin/diagnostics/ingest-runs/${studentId.toString()}`)
        .set('Authorization', `Bearer ${adminToken}`);

      expect(res.status).toBe(200);
      expect(res.body.runs.map((r: { runId: string }) => r.runId)).toEqual(['run-new', 'run-old']);
      expect(res.body.runs[0]).toMatchObject({
        status: 'failed',
        error: 'ZERO_ROWS',
        failureContext: { stage: 'zero-rows', lastPhase: 'validating', platform: 'android' },
      });
    });

    it('returns no runs for a child with no sources', async () => {
      const studentId = new ObjectId();
      await database
        .collection('students')
        .insertOne({ _id: studentId, userId: new ObjectId(), name: 'No Sources' });
      const res = await request(app)
        .get(`/api/admin/diagnostics/ingest-runs/${studentId.toString()}`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(res.status).toBe(200);
      expect(res.body.runs).toEqual([]);
    });
  });
  describe('GET /explain-message/:studentId', () => {
    let adminToken: string;

    beforeAll(async () => {
      ({ token: adminToken } = await createTestAdmin(database, JWT_SECRET, {
        email: 'message-admin@test.com',
        password: 'TestPass123!',
        name: 'Message Admin',
        role: 'admin',
      }));
    });

    it('rejects a request without a token', async () => {
      const res = await request(app).get(
        '/api/admin/diagnostics/explain-message/64b000000000000000000001'
      );
      expect(res.status).toBe(401);
    });

    it('rejects an id that is not a student id', async () => {
      const res = await request(app)
        .get('/api/admin/diagnostics/explain-message/nope')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(res.status).toBe(400);
    });

    it('lists a child’s decisions with a tally, beside what was sent, with no message text', async () => {
      const studentId = new ObjectId().toString();
      const at = new Date();
      await database.collection('notification_decisions').insertMany([
        {
          studentId,
          alertType: 'missing_assignment',
          severity: 'warning',
          recipientKind: 'parent',
          recipientUserId: 'adult-1',
          channel: 'email',
          outcome: 'held',
          reason: 'quiet-hours',
          until: new Date(at.getTime() + 3600_000),
          at,
          expiresAt: new Date(at.getTime() + 86_400_000),
        },
        {
          studentId,
          alertType: 'missing_assignment',
          severity: 'warning',
          recipientKind: 'parent',
          recipientUserId: 'adult-1',
          channel: 'sms',
          outcome: 'skipped',
          reason: 'no-text-number-or-consent',
          at: new Date(at.getTime() - 1000),
          expiresAt: new Date(at.getTime() + 86_400_000),
        },
        {
          studentId: new ObjectId().toString(),
          alertType: 'missing_assignment',
          severity: 'warning',
          recipientKind: 'parent',
          channel: 'push',
          outcome: 'queued',
          reason: 'sent',
          at,
          expiresAt: new Date(at.getTime() + 86_400_000),
        },
      ]);
      await database.collection('communication_logs').insertOne({
        userId: 'adult-1',
        channel: 'email',
        kind: 'alert',
        status: 'sent',
        recipientUserId: 'adult-1',
        studentIds: [studentId],
        subject: 'A secret subject',
        content: 'A secret body',
        recipientEmail: 'adult@example.com',
        createdAt: at,
      });

      const res = await request(app)
        .get(`/api/admin/diagnostics/explain-message/${studentId}?days=7`)
        .set('Authorization', `Bearer ${adminToken}`);

      expect(res.status).toBe(200);
      expect(res.body.decisions.map((d: { channel: string }) => d.channel)).toEqual([
        'email',
        'sms',
      ]);
      expect(res.body.tally).toEqual({
        'email:held:quiet-hours': 1,
        'sms:skipped:no-text-number-or-consent': 1,
      });
      expect(res.body.sends).toHaveLength(1);
      expect(res.body.sends[0]).toMatchObject({ channel: 'email', kind: 'alert', status: 'sent' });
      const text = JSON.stringify(res.body);
      expect(text).not.toContain('secret');
      expect(text).not.toContain('adult@example.com');
    });
  });
});
