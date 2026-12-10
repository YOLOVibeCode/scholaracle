import request from 'supertest';
import express, { type Express } from 'express';
import { MongoClient, ObjectId, type Db } from 'mongodb';
import { AuthService } from '@scholaracle/auth';
import { studentsRouter } from '../students/students';
import { integrationsRouter } from './integrations';
import { authMiddleware } from '../../middleware/auth';
import { createErrorHandler } from '../../middleware/errorHandler';

describe('Integrations API Routes', () => {
  let app: Express;
  let database: Db;
  let mongoClient: MongoClient;
  let authService: AuthService;
  let testToken: string;

  beforeAll(async () => {
    const mongodbUri = process.env['MONGODB_URI'] ?? 'mongodb://localhost:27017';
    const dbName = process.env['MONGODB_DB_NAME'] ?? 'scholaracle_test';

    try {
      mongoClient = new MongoClient(mongodbUri);
      await mongoClient.connect();
      database = mongoClient.db(dbName);
    } catch (error) {
      // eslint-disable-next-line no-console
      console.warn('MongoDB not available, skipping integration tests');
      return;
    }

    authService = new AuthService(database);

    app = express();
    app.use(express.json());
    app.use('/api/students', authMiddleware(authService), studentsRouter({ database }));
    const connectorJwtSecret = 'integrations-test-connector-secret-min-32';
    app.use(
      '/api/integrations',
      authMiddleware(authService),
      integrationsRouter({ database, connectorJwtSecret })
    );
    app.use(createErrorHandler());
  });

  afterAll(async () => {
    if (mongoClient) {
      await mongoClient.close();
    }
  });

  beforeEach(async () => {
    if (database) {
      await database.collection('students').deleteMany({});
      await database.collection('slc_sources').deleteMany({});
      await database.collection('generated_scrapers').deleteMany({});
      await database.collection('scraper_generation_jobs').deleteMany({});
      await database.collection('ai_usage').deleteMany({});
      await database.collection('subscriptions').deleteMany({});
      await database.collection('sync_requests').deleteMany({});
      await database.collection('users').deleteMany({ email: 'integrations@example.com' });

      const registerResult = await authService.register(
        'integrations@example.com',
        'password123',
        'Integrations User'
      );
      if (registerResult.success && registerResult.user && registerResult.token) {
        testToken = registerResult.token;
        const userId = registerResult.user.id;
        if (userId) {
          await database
            .collection('users')
            .updateOne(
              { _id: new ObjectId(userId) },
              { $set: { subscription: { plan: 'starter', status: 'active' } } }
            );
        }
      } else {
        throw new Error(`Failed to register test user: ${registerResult.error ?? 'Unknown error'}`);
      }
    }
  });

  describe('GET /api/integrations', () => {
    it('should return empty array when user has no integrations', async () => {
      const response = await request(app)
        .get('/api/integrations')
        .set('Authorization', `Bearer ${testToken}`);

      expect(response.status).toBe(200);
      expect(response.body).toEqual([]);
    });

    it('should return list of integrations with linkedStudents', async () => {
      const createRes = await request(app)
        .post('/api/integrations')
        .set('Authorization', `Bearer ${testToken}`)
        .send({
          provider: 'canvas',
          adapterId: 'com.instructure.canvas',
          displayName: 'Canvas LMS',
        });
      expect(createRes.status).toBe(201);
      const id = createRes.body.id;

      const response = await request(app)
        .get('/api/integrations')
        .set('Authorization', `Bearer ${testToken}`);

      expect(response.status).toBe(200);
      expect(response.body.length).toBe(1);
      expect(response.body[0].id).toBe(id);
      expect(response.body[0].provider).toBe('canvas');
      expect(response.body[0].displayName).toBe('Canvas LMS');
      expect(response.body[0].linkedStudents).toBe(0);
    });

    it('should return 401 without token', async () => {
      const response = await request(app).get('/api/integrations');
      expect(response.status).toBe(401);
    });
  });

  describe('POST /api/integrations', () => {
    it('should create integration with required fields', async () => {
      const response = await request(app)
        .post('/api/integrations')
        .set('Authorization', `Bearer ${testToken}`)
        .send({
          provider: 'skyward',
          adapterId: 'com.hobbyist.skyward-x',
          displayName: 'District Portal',
        });

      expect(response.status).toBe(201);
      expect(response.body).toMatchObject({
        provider: 'skyward',
        adapterId: 'com.hobbyist.skyward-x',
        displayName: 'District Portal',
        enabled: true,
      });
      expect(response.body.id).toBeDefined();
      expect(response.body.createdAt).toBeDefined();
      expect(response.body.updatedAt).toBeDefined();
    });

    it('should create integration with optional schedule, dataTypes, enabled', async () => {
      const response = await request(app)
        .post('/api/integrations')
        .set('Authorization', `Bearer ${testToken}`)
        .send({
          provider: 'canvas',
          adapterId: 'com.instructure.canvas',
          displayName: 'Canvas',
          schedule: 'hourly',
          dataTypes: ['grades'],
          enabled: false,
        });

      expect(response.status).toBe(201);
      expect(response.body.schedule).toBe('hourly');
      expect(response.body.dataTypes).toEqual(['grades']);
      expect(response.body.enabled).toBe(false);
    });

    it('should return 400 when body is invalid', async () => {
      const response = await request(app)
        .post('/api/integrations')
        .set('Authorization', `Bearer ${testToken}`)
        .send({ provider: '', adapterId: '', displayName: '' });

      expect(response.status).toBe(400);
      expect(response.body.success).toBe(false);
    });

    it('should return 401 without token', async () => {
      const response = await request(app).post('/api/integrations').send({
        provider: 'canvas',
        adapterId: 'com.instructure.canvas',
        displayName: 'Canvas',
      });
      expect(response.status).toBe(401);
    });
  });

  describe('GET /api/integrations/:id', () => {
    it('should return integration by id', async () => {
      const createRes = await request(app)
        .post('/api/integrations')
        .set('Authorization', `Bearer ${testToken}`)
        .send({
          provider: 'canvas',
          adapterId: 'com.instructure.canvas',
          displayName: 'My Canvas',
        });
      const id = createRes.body.id;

      const response = await request(app)
        .get(`/api/integrations/${id}`)
        .set('Authorization', `Bearer ${testToken}`);

      expect(response.status).toBe(200);
      expect(response.body.id).toBe(id);
      expect(response.body.displayName).toBe('My Canvas');
    });

    it('should return 404 for non-existent integration', async () => {
      const response = await request(app)
        .get('/api/integrations/non-existent-id')
        .set('Authorization', `Bearer ${testToken}`);

      expect(response.status).toBe(404);
      expect(response.body.success).toBe(false);
    });

    it('should return 401 without token', async () => {
      const response = await request(app).get('/api/integrations/some-id');
      expect(response.status).toBe(401);
    });
  });

  describe('PUT /api/integrations/:id', () => {
    it('should update integration', async () => {
      const createRes = await request(app)
        .post('/api/integrations')
        .set('Authorization', `Bearer ${testToken}`)
        .send({
          provider: 'canvas',
          adapterId: 'com.instructure.canvas',
          displayName: 'Original',
        });
      const id = createRes.body.id;

      const response = await request(app)
        .put(`/api/integrations/${id}`)
        .set('Authorization', `Bearer ${testToken}`)
        .send({ displayName: 'Updated Name' });

      expect(response.status).toBe(200);
      expect(response.body.displayName).toBe('Updated Name');

      const getRes = await request(app)
        .get(`/api/integrations/${id}`)
        .set('Authorization', `Bearer ${testToken}`);
      expect(getRes.body.displayName).toBe('Updated Name');
    });

    it('should return 404 when updating non-existent integration', async () => {
      const response = await request(app)
        .put('/api/integrations/non-existent-id')
        .set('Authorization', `Bearer ${testToken}`)
        .send({ displayName: 'Updated' });

      expect(response.status).toBe(404);
      expect(response.body.success).toBe(false);
    });
  });

  describe('DELETE /api/integrations/:id', () => {
    it('should delete integration', async () => {
      const createRes = await request(app)
        .post('/api/integrations')
        .set('Authorization', `Bearer ${testToken}`)
        .send({
          provider: 'canvas',
          adapterId: 'com.instructure.canvas',
          displayName: 'To Delete',
        });
      const id = createRes.body.id;

      const response = await request(app)
        .delete(`/api/integrations/${id}`)
        .set('Authorization', `Bearer ${testToken}`);

      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);

      const getRes = await request(app)
        .get(`/api/integrations/${id}`)
        .set('Authorization', `Bearer ${testToken}`);
      expect(getRes.status).toBe(404);
    });

    it('should return 404 when deleting non-existent integration', async () => {
      const response = await request(app)
        .delete('/api/integrations/non-existent-id')
        .set('Authorization', `Bearer ${testToken}`);

      expect(response.status).toBe(404);
      expect(response.body.success).toBe(false);
    });
  });

  describe('GET /api/integrations/:id/students', () => {
    it('should return empty array when no students linked', async () => {
      const createRes = await request(app)
        .post('/api/integrations')
        .set('Authorization', `Bearer ${testToken}`)
        .send({
          provider: 'canvas',
          adapterId: 'com.instructure.canvas',
          displayName: 'Canvas',
        });
      const id = createRes.body.id;

      const response = await request(app)
        .get(`/api/integrations/${id}/students`)
        .set('Authorization', `Bearer ${testToken}`);

      expect(response.status).toBe(200);
      expect(response.body).toEqual([]);
    });

    it('should return linked students after assign', async () => {
      const createIntRes = await request(app)
        .post('/api/integrations')
        .set('Authorization', `Bearer ${testToken}`)
        .send({
          provider: 'canvas',
          adapterId: 'com.instructure.canvas',
          displayName: 'Canvas',
        });
      const integrationId = createIntRes.body.id;

      const createStudentRes = await request(app)
        .post('/api/students')
        .set('Authorization', `Bearer ${testToken}`)
        .send({ name: 'Test Student', grade: 10 });
      const studentId = createStudentRes.body.id;

      await request(app)
        .post(`/api/integrations/${integrationId}/students/${studentId}`)
        .set('Authorization', `Bearer ${testToken}`)
        .send({});

      const response = await request(app)
        .get(`/api/integrations/${integrationId}/students`)
        .set('Authorization', `Bearer ${testToken}`);

      expect(response.status).toBe(200);
      expect(response.body.length).toBe(1);
      expect(response.body[0].studentId).toBe(studentId);
      expect(response.body[0].studentName).toBe('Test Student');
    });

    it('should return 404 for non-existent integration', async () => {
      const response = await request(app)
        .get('/api/integrations/non-existent-id/students')
        .set('Authorization', `Bearer ${testToken}`);

      expect(response.status).toBe(404);
      expect(response.body.success).toBe(false);
    });
  });

  describe('POST /api/integrations/:id/students/:studentId', () => {
    it('should assign student to integration without credentials', async () => {
      const createIntRes = await request(app)
        .post('/api/integrations')
        .set('Authorization', `Bearer ${testToken}`)
        .send({
          provider: 'canvas',
          adapterId: 'com.instructure.canvas',
          displayName: 'Canvas',
        });
      const integrationId = createIntRes.body.id;

      const createStudentRes = await request(app)
        .post('/api/students')
        .set('Authorization', `Bearer ${testToken}`)
        .send({ name: 'Linked Student', grade: 9 });
      const studentId = createStudentRes.body.id;

      const response = await request(app)
        .post(`/api/integrations/${integrationId}/students/${studentId}`)
        .set('Authorization', `Bearer ${testToken}`)
        .send({});

      expect(response.status).toBe(201);
      expect(response.body.studentId).toBe(studentId);
      expect(response.body.integrationId).toBe(integrationId);
      expect(response.body.hasCredentials).toBe(false);
    });

    it('should assign student with credentials when provided', async () => {
      const encKey = process.env['CREDENTIALS_ENCRYPTION_KEY'];
      process.env['CREDENTIALS_ENCRYPTION_KEY'] = 'test-32-byte-key-for-aes-256!!!!!!';

      const createIntRes = await request(app)
        .post('/api/integrations')
        .set('Authorization', `Bearer ${testToken}`)
        .send({
          provider: 'canvas',
          adapterId: 'com.instructure.canvas',
          displayName: 'Canvas',
        });
      const integrationId = createIntRes.body.id;

      const createStudentRes = await request(app)
        .post('/api/students')
        .set('Authorization', `Bearer ${testToken}`)
        .send({ name: 'Student With Creds', grade: 11 });
      const studentId = createStudentRes.body.id;

      const response = await request(app)
        .post(`/api/integrations/${integrationId}/students/${studentId}`)
        .set('Authorization', `Bearer ${testToken}`)
        .send({
          credentials: {
            authType: 'api',
            accessToken: 'secret-token',
          },
        });

      if (encKey !== undefined) process.env['CREDENTIALS_ENCRYPTION_KEY'] = encKey;
      else delete process.env['CREDENTIALS_ENCRYPTION_KEY'];

      expect(response.status).toBe(201);
      expect(response.body.studentId).toBe(studentId);
      expect(response.body.hasCredentials).toBe(true);
    });

    it('should return 404 when integration does not exist', async () => {
      const createStudentRes = await request(app)
        .post('/api/students')
        .set('Authorization', `Bearer ${testToken}`)
        .send({ name: 'Student', grade: 9 });
      const studentId = createStudentRes.body.id;

      const response = await request(app)
        .post(`/api/integrations/non-existent-id/students/${studentId}`)
        .set('Authorization', `Bearer ${testToken}`)
        .send({});

      expect(response.status).toBe(404);
      expect(response.body.success).toBe(false);
    });

    it('should return 404 when student does not exist', async () => {
      const createIntRes = await request(app)
        .post('/api/integrations')
        .set('Authorization', `Bearer ${testToken}`)
        .send({
          provider: 'canvas',
          adapterId: 'com.instructure.canvas',
          displayName: 'Canvas',
        });
      const integrationId = createIntRes.body.id;
      const nonExistentStudentId = '000000000000000000000000';

      const response = await request(app)
        .post(`/api/integrations/${integrationId}/students/${nonExistentStudentId}`)
        .set('Authorization', `Bearer ${testToken}`)
        .send({});

      expect(response.status).toBe(404);
      expect(response.body.success).toBe(false);
    });

    it('rejects authType:login credentials with 400 — server does not store portal passwords', async () => {
      const createIntRes = await request(app)
        .post('/api/integrations')
        .set('Authorization', `Bearer ${testToken}`)
        .send({
          provider: 'canvas',
          adapterId: 'com.instructure.canvas',
          displayName: 'Canvas Login Reject',
        });
      expect(createIntRes.status).toBe(201);
      const integrationId = createIntRes.body.id as string;

      const createStudentRes = await request(app)
        .post('/api/students')
        .set('Authorization', `Bearer ${testToken}`)
        .send({ name: 'Login Cred Student', grade: 9 });
      expect(createStudentRes.status).toBe(201);
      const studentId = createStudentRes.body.id as string;

      const response = await request(app)
        .post(`/api/integrations/${integrationId}/students/${studentId}`)
        .set('Authorization', `Bearer ${testToken}`)
        .send({
          credentials: { authType: 'login', username: 'parent', password: 'secret' },
        });

      expect(response.status).toBe(400);
      expect(JSON.stringify(response.body)).toMatch(/client|device|app|extension/i);
    });
  });

  describe('DELETE /api/integrations/:id/students/:studentId', () => {
    it('should unlink student from integration', async () => {
      const createIntRes = await request(app)
        .post('/api/integrations')
        .set('Authorization', `Bearer ${testToken}`)
        .send({
          provider: 'canvas',
          adapterId: 'com.instructure.canvas',
          displayName: 'Canvas',
        });
      const integrationId = createIntRes.body.id;

      const createStudentRes = await request(app)
        .post('/api/students')
        .set('Authorization', `Bearer ${testToken}`)
        .send({ name: 'To Unlink', grade: 10 });
      const studentId = createStudentRes.body.id;

      await request(app)
        .post(`/api/integrations/${integrationId}/students/${studentId}`)
        .set('Authorization', `Bearer ${testToken}`)
        .send({});

      const response = await request(app)
        .delete(`/api/integrations/${integrationId}/students/${studentId}`)
        .set('Authorization', `Bearer ${testToken}`);

      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);

      const listRes = await request(app)
        .get(`/api/integrations/${integrationId}/students`)
        .set('Authorization', `Bearer ${testToken}`);
      expect(listRes.body.length).toBe(0);
    });

    it('should return 404 when integration does not exist', async () => {
      const createStudentRes = await request(app)
        .post('/api/students')
        .set('Authorization', `Bearer ${testToken}`)
        .send({ name: 'Student', grade: 9 });
      const studentId = createStudentRes.body.id;

      const response = await request(app)
        .delete(`/api/integrations/non-existent-id/students/${studentId}`)
        .set('Authorization', `Bearer ${testToken}`);

      expect(response.status).toBe(404);
      expect(response.body.success).toBe(false);
    });

    it('should return 404 when student is not linked', async () => {
      const createIntRes = await request(app)
        .post('/api/integrations')
        .set('Authorization', `Bearer ${testToken}`)
        .send({
          provider: 'canvas',
          adapterId: 'com.instructure.canvas',
          displayName: 'Canvas',
        });
      const integrationId = createIntRes.body.id;

      const createStudentRes = await request(app)
        .post('/api/students')
        .set('Authorization', `Bearer ${testToken}`)
        .send({ name: 'Not Linked', grade: 9 });
      const studentId = createStudentRes.body.id;

      const response = await request(app)
        .delete(`/api/integrations/${integrationId}/students/${studentId}`)
        .set('Authorization', `Bearer ${testToken}`);

      expect(response.status).toBe(404);
      expect(response.body.success).toBe(false);
    });
  });

  describe('POST /api/integrations/generate-scraper', () => {
    it('returns 401 without token', async () => {
      const response = await request(app).post('/api/integrations/generate-scraper').send({
        platformName: 'OtherLMS',
        loginUrl: 'https://example.edu/login',
        loginMethod: 'form',
      });
      expect(response.status).toBe(401);
    });

    it('returns 400 when missing platformName, loginUrl, or loginMethod', async () => {
      const response = await request(app)
        .post('/api/integrations/generate-scraper')
        .set('Authorization', `Bearer ${testToken}`)
        .send({ platformName: 'Canvas' });
      expect(response.status).toBe(400);
      expect(response.body.error).toContain('Missing required fields');
    });

    it('returns 410 and does not record AI usage for scraper_generation', async () => {
      if (!database) return;
      const user = await database
        .collection('users')
        .findOne({ email: 'integrations@example.com' });
      if (!user) throw new Error('Test user not found');
      const userId = (user._id as import('mongodb').ObjectId).toString();

      await database.collection('ai_usage').insertOne({
        userId,
        feature: 'scraper_generation',
        at: new Date(),
      });
      const countBefore = await database.collection('ai_usage').countDocuments({
        userId,
        feature: 'scraper_generation',
      });

      const response = await request(app)
        .post('/api/integrations/generate-scraper')
        .set('Authorization', `Bearer ${testToken}`)
        .send({
          platformName: 'UnknownLMS',
          loginUrl: 'https://unknown.example.edu/login',
          loginMethod: 'form',
        });

      expect(response.status).toBe(410);
      expect(response.body.success).toBe(false);
      expect(response.body.error).toMatch(/mobile app/i);

      const countAfter = await database.collection('ai_usage').countDocuments({
        userId,
        feature: 'scraper_generation',
      });
      expect(countAfter).toBe(countBefore);
    });
  });

  describe('GET /api/integrations/scraper-script', () => {
    it('returns 401 without token', async () => {
      const response = await request(app).get('/api/integrations/scraper-script');
      expect(response.status).toBe(401);
    });

    it('returns 410', async () => {
      const response = await request(app)
        .get('/api/integrations/scraper-script')
        .set('Authorization', `Bearer ${testToken}`);
      expect(response.status).toBe(410);
      expect(response.body.success).toBe(false);
      expect(response.body.error).toMatch(/mobile app/i);
    });
  });

  describe('GET /api/integrations/generate-status', () => {
    it('returns 401 without token', async () => {
      const response = await request(app)
        .get('/api/integrations/generate-status?jobId=some-id')
        .send();
      expect(response.status).toBe(401);
    });

    it('returns 400 when jobId is missing', async () => {
      const response = await request(app)
        .get('/api/integrations/generate-status')
        .set('Authorization', `Bearer ${testToken}`);
      expect(response.status).toBe(400);
      expect(response.body.error).toContain('jobId');
    });

    it('returns 404 when job not found', async () => {
      const response = await request(app)
        .get('/api/integrations/generate-status?jobId=00000000-0000-0000-0000-000000000000')
        .set('Authorization', `Bearer ${testToken}`);
      expect(response.status).toBe(404);
      expect(response.body.error).toContain('Job not found');
    });

    it('returns 200 with status and result when job is ready', async () => {
      if (!database) return;
      const user = await database
        .collection('users')
        .findOne({ email: 'integrations@example.com' });
      if (!user) throw new Error('Test user not found');
      const userId = (user._id as import('mongodb').ObjectId).toString();
      const jobId = 'test-ready-job-id';
      await database.collection('scraper_generation_jobs').insertOne({
        jobId,
        userId,
        platformName: 'TestPlatform',
        loginUrl: 'https://test.edu',
        cacheKey: 'abc',
        status: 'ready',
        createdAt: new Date(),
        updatedAt: new Date(),
        steps: [],
        result: {
          scraperId: '507f1f77bcf86cd799439011',
          scraperCode: '// test',
          transformerCode: '// test',
          metadata: '{}',
        },
      });
      const response = await request(app)
        .get(`/api/integrations/generate-status?jobId=${encodeURIComponent(jobId)}`)
        .set('Authorization', `Bearer ${testToken}`);
      expect(response.status).toBe(200);
      expect(response.body.jobId).toBe(jobId);
      expect(response.body.status).toBe('ready');
      expect(response.body.result).toBeDefined();
      expect(response.body.result.scraperId).toBe('507f1f77bcf86cd799439011');
    });
  });

  describe('POST /api/integrations/scraper-download', () => {
    it('returns 401 without token', async () => {
      const response = await request(app).post('/api/integrations/scraper-download').send({
        os: 'mac',
        platform: 'Canvas',
        url: 'https://canvas.example.edu',
      });
      expect(response.status).toBe(401);
    });

    it('returns 410', async () => {
      const response = await request(app)
        .post('/api/integrations/scraper-download')
        .set('Authorization', `Bearer ${testToken}`)
        .send({
          os: 'mac',
          connections: [
            {
              platformId: 'canvas',
              platformName: 'Canvas',
              loginUrl: 'https://canvas.example.edu',
              credentials: { username: 'u', password: 'p' },
            },
          ],
        });
      expect(response.status).toBe(410);
      expect(response.body.success).toBe(false);
      expect(response.body.error).toMatch(/mobile app/i);
    });
  });

  describe('POST /api/integrations/scraper-token', () => {
    it('should return 401 without token', async () => {
      const res = await request(app).post('/api/integrations/scraper-token').send({});
      expect(res.status).toBe(401);
    });

    it('should generate a scraper token and return token + jti + expiresIn', async () => {
      const res = await request(app)
        .post('/api/integrations/scraper-token')
        .set('Authorization', `Bearer ${testToken}`)
        .send({ deviceId: 'integrations-test-device' });
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.token).toBeDefined();
      expect(res.body.jti).toBeDefined();
      expect(res.body.deviceId).toBe('integrations-test-device');
      expect(res.body.expiresIn).toBe('90d');
    });
  });

  describe('GET /api/integrations/scraper-token', () => {
    it('should return 401 without token', async () => {
      const res = await request(app).get('/api/integrations/scraper-token');
      expect(res.status).toBe(401);
    });

    it('should return status: none when user has no scraper token', async () => {
      const res = await request(app)
        .get('/api/integrations/scraper-token')
        .set('Authorization', `Bearer ${testToken}`)
        .send({});
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.status).toBe('none');
    });
  });

  describe('DELETE /api/integrations/scraper-token', () => {
    it('should return 401 without token', async () => {
      const res = await request(app).delete('/api/integrations/scraper-token');
      expect(res.status).toBe(401);
    });

    it('should revoke scraper token and return 200', async () => {
      await request(app)
        .post('/api/integrations/scraper-token')
        .set('Authorization', `Bearer ${testToken}`)
        .send({ deviceId: 'revoke-test-device' });

      const res = await request(app)
        .delete('/api/integrations/scraper-token')
        .set('Authorization', `Bearer ${testToken}`)
        .send({ deviceId: 'revoke-test-device' });
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.revoked).toBe(true);
    });
  });

  describe('GET /api/integrations/sync-requests/pending', () => {
    it('should return pending parent sync requests', async () => {
      const user = await database
        .collection('users')
        .findOne({ email: 'integrations@example.com' });
      const userId = user?._id?.toString() ?? '';
      await database.collection('sync_requests').insertOne({
        syncRequestId: 'sync-pending-int-1',
        studentId: 'stu-1',
        sourceId: 'src-1',
        requestedByUserId: userId,
        createdAt: new Date(),
        fulfilledAt: null,
      });
      const res = await request(app)
        .get('/api/integrations/sync-requests/pending')
        .set('Authorization', `Bearer ${testToken}`);
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.pending).toHaveLength(1);
      expect(res.body.pending[0].syncRequestId).toBe('sync-pending-int-1');
    });
  });

  describe('POST /api/integrations/reconciliation/:id/create', () => {
    const PENDING = 'slc_pending_student_reconciliation';

    async function signedInUserId(): Promise<string> {
      const user = await database
        .collection('users')
        .findOne({ email: 'integrations@example.com' });
      return user!._id.toHexString();
    }

    async function addPending(userId: string, studentExternalId: string): Promise<string> {
      const inserted = await database.collection(PENDING).insertOne({
        userId,
        studentExternalId,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      return inserted.insertedId.toHexString();
    }

    beforeEach(async () => {
      await database.collection(PENDING).deleteMany({});
    });

    it('creates the student when the plan has room', async () => {
      const userId = await signedInUserId();
      const pendingId = await addPending(userId, 'ext-first');

      const res = await request(app)
        .post(`/api/integrations/reconciliation/${pendingId}/create`)
        .set('Authorization', `Bearer ${testToken}`)
        .send({ name: 'First Kid' });

      expect(res.status).toBe(201);
      expect(res.body.student.name).toBe('First Kid');
      expect(await database.collection('students').countDocuments({})).toBe(1);
    });

    it('refuses a student over the plan limit, as adding one by hand does', async () => {
      const userId = await signedInUserId();
      await database.collection('students').insertOne({
        userId: new ObjectId(userId),
        name: 'Existing Kid',
        studentId: 'ext-existing',
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      const pendingId = await addPending(userId, 'ext-second');

      const res = await request(app)
        .post(`/api/integrations/reconciliation/${pendingId}/create`)
        .set('Authorization', `Bearer ${testToken}`)
        .send({ name: 'Second Kid' });

      expect(res.status).toBe(403);
      expect(res.body).toMatchObject({
        success: false,
        code: 'PLAN_LIMIT_REACHED',
        currentPlan: 'free',
        maxStudents: 1,
        currentCount: 1,
      });
      expect(await database.collection('students').countDocuments({})).toBe(1);
      const pending = await database.collection(PENDING).findOne({ _id: new ObjectId(pendingId) });
      expect(pending!['linkedStudentId']).toBeUndefined();
    });

    it('still links to a student the account already has when the plan is full', async () => {
      const userId = await signedInUserId();
      const existing = await database.collection('students').insertOne({
        userId: new ObjectId(userId),
        name: 'Existing Kid',
        studentId: 'ext-existing',
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      const pendingId = await addPending(userId, 'ext-second');

      const res = await request(app)
        .post(`/api/integrations/reconciliation/${pendingId}/link`)
        .set('Authorization', `Bearer ${testToken}`)
        .send({ studentId: existing.insertedId.toHexString() });

      expect(res.status).toBe(200);
      expect(res.body.linkedStudentId).toBe(existing.insertedId.toHexString());
    });
  });

  describe('GET /api/integrations/reconciliation/pending', () => {
    it('should return 401 without token', async () => {
      const res = await request(app).get('/api/integrations/reconciliation/pending');
      expect(res.status).toBe(401);
    });

    it('should return empty array when user has no pending reconciliations', async () => {
      const res = await request(app)
        .get('/api/integrations/reconciliation/pending')
        .set('Authorization', `Bearer ${testToken}`);
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(Array.isArray(res.body.pending)).toBe(true);
      expect(res.body.pending).toHaveLength(0);
    });
  });

  describe('POST /api/integrations/scraper-report', () => {
    it('should return 401 without token', async () => {
      const res = await request(app)
        .post('/api/integrations/scraper-report')
        .send({ outcome: 'success' });
      expect(res.status).toBe(401);
    });

    it('should return 200 when report submitted', async () => {
      const res = await request(app)
        .post('/api/integrations/scraper-report')
        .set('Authorization', `Bearer ${testToken}`)
        .send({
          outcome: 'success',
          scraperId: 'scraper-1',
          platformName: 'Canvas',
          durationMs: 5000,
        });
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
    });
  });
});
