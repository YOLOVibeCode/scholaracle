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
});
