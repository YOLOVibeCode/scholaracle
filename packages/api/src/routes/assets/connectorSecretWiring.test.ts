/**
 * Phone and CLI files and AI help must accept the connector tokens the server mints.
 *
 * The server signs connector tokens with CONNECTOR_JWT_SECRET and refuses to start when it
 * equals JWT_SECRET. The asset upload/serve routers and scraper-assist verified connector
 * tokens with JWT_SECRET, so every real token got 401 there while ingest accepted it. The
 * phone hides a failed upload, so the files were silently missing. Unit tests used one secret
 * for both, which is why nothing caught it: this test goes through createApp with two.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { MongoClient, type Db } from 'mongodb';
import { AuthService, ConnectorTokenService } from '@scholaracle/auth';
import { seedActiveConnectorJti } from '../../testHelpers/connectorDeviceTestSeed';

jest.mock('@sendgrid/mail', () => {
  const mockSend = jest
    .fn()
    .mockResolvedValue([{ statusCode: 202, body: { message_id: 'email-123' } }]);
  return {
    __esModule: true,
    default: { setApiKey: jest.fn(), send: mockSend },
  };
});

jest.mock('firebase-admin', () => ({
  __esModule: true,
  messaging: jest.fn(() => ({ send: jest.fn().mockResolvedValue('fcm-message-id') })),
  initializeApp: jest.fn(),
}));

import { createApp } from '../../server';

const EMAIL = 'connector-secret-wiring@test.com';
const SERVER_SECRET = 'connector-wiring-user-secret-do-not-use-in-prod';
const CONNECTOR_SECRET = 'connector-wiring-connector-secret-do-not-use-in-prod';
const DEVICE_ID = 'connector-wiring-device';
const SOURCE_ID = 'connector-wiring-source';
const CONTENT_HASH = 'c0ffee0123456789';

const UPLOAD_BODY = {
  data: Buffer.from('hello').toString('base64'),
  sourceId: SOURCE_ID,
  provider: 'canvas',
  originalUrl: 'https://school.instructure.com/files/777/download',
  contentHash: CONTENT_HASH,
  fileName: 'worksheet.pdf',
  mimeType: 'application/pdf',
  entityType: 'courseMaterial',
  entityExternalId: 'canvas-file-777',
};

describe('Connector token secret — assets and scraper-assist', () => {
  let mongoClient: MongoClient;
  let database: Db;
  let app: ReturnType<typeof createApp>;
  let userId: string;
  let connectorToken: string;
  let tokenSignedWithUserSecret: string;
  let assetDir: string;
  const previousAssetStore = process.env['ASSET_STORE'];
  const previousAssetPath = process.env['ASSET_STORAGE_PATH'];

  const cleanUp = async (): Promise<void> => {
    const existing = await database.collection('users').findOne({ email: EMAIL });
    const id = existing?._id?.toString();
    await database.collection('users').deleteMany({ email: EMAIL });
    await database.collection('slc_assets').deleteMany({ sourceId: SOURCE_ID });
    if (id) {
      await database.collection('slc_devices').deleteMany({ userId: id });
      await database.collection('revoked_connector_tokens').deleteMany({ userId: id });
      await database.collection('scraper_assist_usage').deleteMany({ userId: id });
    }
  };

  beforeAll(async () => {
    assetDir = mkdtempSync(join(tmpdir(), 'connector-secret-wiring-'));
    process.env['ASSET_STORE'] = 'local';
    process.env['ASSET_STORAGE_PATH'] = assetDir;

    const uri = process.env['MONGODB_URI'] ?? 'mongodb://localhost:27017';
    const dbName = process.env['MONGODB_DB_NAME'] ?? 'scholaracle_test';
    mongoClient = new MongoClient(uri);
    await mongoClient.connect();
    database = mongoClient.db(dbName);
    await cleanUp();

    app = createApp(
      {
        jwtSecret: SERVER_SECRET,
        connectorJwtSecret: CONNECTOR_SECRET,
        sendGridApiKey: 'SG.test-key',
        sendGridFromEmail: 'test@example.com',
        sendGridFromName: 'Test',
      },
      database
    );

    const registered = await new AuthService(database, SERVER_SECRET).register(
      EMAIL,
      'password123',
      'Connector Secret Wiring'
    );
    if (!registered.success || !registered.token || !registered.user) {
      throw new Error('Failed to create the connector-secret test user');
    }
    userId = registered.user.id;

    // Mint the way the phone does: the parent session asks for a per-device connector token.
    const minted = await request(app)
      .post('/api/integrations/scraper-token')
      .set('Authorization', `Bearer ${registered.token}`)
      .send({ deviceId: DEVICE_ID });
    if (minted.status !== 200 || typeof minted.body.token !== 'string') {
      throw new Error(`Minting the connector token failed: ${minted.status}`);
    }
    connectorToken = minted.body.token as string;

    // Same shape and an active jti, but signed with the user secret: must stay refused.
    tokenSignedWithUserSecret = new ConnectorTokenService(SERVER_SECRET).createToken(
      userId,
      'jti-user-secret',
      'user-secret-device'
    );
    await seedActiveConnectorJti(database, userId, 'user-secret-device', 'jti-user-secret');
  });

  afterAll(async () => {
    await cleanUp();
    await mongoClient.close();
    rmSync(assetDir, { recursive: true, force: true });
    if (previousAssetStore === undefined) delete process.env['ASSET_STORE'];
    else process.env['ASSET_STORE'] = previousAssetStore;
    if (previousAssetPath === undefined) delete process.env['ASSET_STORAGE_PATH'];
    else process.env['ASSET_STORAGE_PATH'] = previousAssetPath;
  });

  it('the minted token is one ingest accepts', async () => {
    const res = await request(app)
      .get('/api/ingest/v1/sources')
      .set('Authorization', `Bearer ${connectorToken}`);

    expect(res.status).toBe(200);
  });

  it('uploads a file, finds it by hash, and serves it back with that same token', async () => {
    const uploaded = await request(app)
      .post('/api/ingest/v1/assets/upload-base64')
      .set('Authorization', `Bearer ${connectorToken}`)
      .send(UPLOAD_BODY);
    expect(uploaded.status).toBe(200);
    const assetId = uploaded.body.assetId as string;
    expect(typeof assetId).toBe('string');

    const checked = await request(app)
      .get('/api/ingest/v1/assets/check')
      .query({ sourceId: SOURCE_ID, contentHash: CONTENT_HASH })
      .set('Authorization', `Bearer ${connectorToken}`);
    expect(checked.status).toBe(200);
    expect(checked.body).toMatchObject({ exists: true, assetId });

    const served = await request(app)
      .get(`/api/assets/${assetId}`)
      .set('Authorization', `Bearer ${connectorToken}`)
      .buffer(true)
      .parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => done(null, Buffer.concat(chunks)));
      });
    expect(served.status).toBe(200);
    expect((served.body as Buffer).toString()).toBe('hello');
  });

  it('reaches scraper-assist with that same token (a bad body is a 400, not a 401)', async () => {
    const res = await request(app)
      .post('/api/ingest/v1/ai/scraper-assist')
      .set('Authorization', `Bearer ${connectorToken}`)
      .send({});

    expect(res.status).toBe(400);
  });

  it('still turns away a connector-shaped token signed with the user secret', async () => {
    const upload = await request(app)
      .post('/api/ingest/v1/assets/upload-base64')
      .set('Authorization', `Bearer ${tokenSignedWithUserSecret}`)
      .send(UPLOAD_BODY);
    const assist = await request(app)
      .post('/api/ingest/v1/ai/scraper-assist')
      .set('Authorization', `Bearer ${tokenSignedWithUserSecret}`)
      .send({});
    const serve = await request(app)
      .get('/api/assets/00000000-0000-0000-0000-000000000000')
      .set('Authorization', `Bearer ${tokenSignedWithUserSecret}`);

    expect([upload.status, assist.status, serve.status]).toEqual([401, 401, 401]);
  });

  it('still turns away requests with no token', async () => {
    const upload = await request(app).post('/api/ingest/v1/assets/upload-base64').send({});
    const assist = await request(app).post('/api/ingest/v1/ai/scraper-assist').send({});
    const serve = await request(app).get('/api/assets/00000000-0000-0000-0000-000000000000');

    expect([upload.status, assist.status, serve.status]).toEqual([401, 401, 401]);
  });
});
