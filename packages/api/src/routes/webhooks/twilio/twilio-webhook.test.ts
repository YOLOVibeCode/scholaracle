import request from 'supertest';
import express, { type Express } from 'express';
import { MongoClient, type Db } from 'mongodb';
import { MongoMemoryServer } from 'mongodb-memory-server';
import querystring from 'node:querystring';
import {
  SCHOLARMANCY_SMS_PURPOSE,
  SMS_INBOUND_WEBHOOK_URL,
  SMS_STATUS_WEBHOOK_URL,
} from '@scholaracle/contracts';
import { twilioWebhookRouter } from './twilio-webhook.router';
import { signRelayInboundBody } from '../../../services/sms/verifyRelayInboundSignature';
import { SmsConsentRepository } from '@scholaracle/database';
import { isGsm7 } from '@scholaracle/agents';

const RELAY_SECRET = 'test-relay-inbound-secret';

function signedPost(
  app: Express,
  path: string,
  publicUrl: string,
  fields: Record<string, string>
): request.Test {
  const rawBody = querystring.stringify(fields);
  const sig = signRelayInboundBody(publicUrl, rawBody, RELAY_SECRET);
  return request(app)
    .post(path)
    .set('Content-Type', 'application/x-www-form-urlencoded')
    .set('x-relay-signature', sig)
    .send(rawBody);
}

describe('Twilio Webhooks (relay)', () => {
  let app: Express;
  let client: MongoClient;
  let database: Db;
  let mongoServer: MongoMemoryServer;

  beforeAll(async () => {
    mongoServer = await MongoMemoryServer.create();
    client = new MongoClient(mongoServer.getUri());
    await client.connect();
    database = client.db('scholaracle_test');

    process.env['RELAY_INBOUND_SECRET'] = RELAY_SECRET;

    app = express();
    app.use(
      '/api/webhooks/twilio',
      twilioWebhookRouter({
        database,
        relayInboundSecret: RELAY_SECRET,
      })
    );
  });

  afterAll(async () => {
    delete process.env['RELAY_INBOUND_SECRET'];
    await client.close();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await database.collection('communication_logs').deleteMany({});
    await database.collection('sms_consents').deleteMany({});
    await database.collection('webhook_events').deleteMany({});
  });

  describe('signature', () => {
    it('rejects missing signature with 401', async () => {
      const res = await request(app)
        .post('/api/webhooks/twilio/sms')
        .send({ Body: 'STOP', From: '+15005550006' });
      expect(res.status).toBe(401);
    });

    it('rejects invalid signature with 401', async () => {
      const rawBody = querystring.stringify({ From: '+15005550006', Body: 'STOP' });
      const res = await request(app)
        .post('/api/webhooks/twilio/sms')
        .set('Content-Type', 'application/x-www-form-urlencoded')
        .set('x-relay-signature', 'not-valid-base64-sig')
        .send(rawBody);
      expect(res.status).toBe(401);
    });

    it('rejects tampered body with 401', async () => {
      const rawBody = querystring.stringify({ From: '+15005550006', Body: 'STOP' });
      const sig = signRelayInboundBody(SMS_INBOUND_WEBHOOK_URL, rawBody, RELAY_SECRET);
      const res = await request(app)
        .post('/api/webhooks/twilio/sms')
        .set('Content-Type', 'application/x-www-form-urlencoded')
        .set('x-relay-signature', sig)
        .send(`${rawBody}&tampered=1`);
      expect(res.status).toBe(401);
    });

    it('rejects replay after max age window with 401', async () => {
      jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
      const baseMs = new Date('2020-06-01T12:00:00.000Z').getTime();
      jest.setSystemTime(baseMs);
      const tsSec = String(Math.floor(baseMs / 1000));
      const fields: Record<string, string> = {
        From: '+15005550006',
        Body: 'STOP',
        Timestamp: tsSec,
      };
      const rawBody = querystring.stringify(fields);
      const sig = signRelayInboundBody(SMS_INBOUND_WEBHOOK_URL, rawBody, RELAY_SECRET);
      const resFresh = await request(app)
        .post('/api/webhooks/twilio/sms')
        .set('Content-Type', 'application/x-www-form-urlencoded')
        .set('x-relay-signature', sig)
        .send(rawBody);
      expect(resFresh.status).toBe(200);

      jest.setSystemTime(baseMs + 6 * 60 * 1000);
      const resStale = await request(app)
        .post('/api/webhooks/twilio/sms')
        .set('Content-Type', 'application/x-www-form-urlencoded')
        .set('x-relay-signature', sig)
        .send(rawBody);
      expect(resStale.status).toBe(401);

      jest.useRealTimers();
    });
  });

  describe('POST /sms', () => {
    it('records opt-out for STOP with empty TwiML', async () => {
      const res = await signedPost(app, '/api/webhooks/twilio/sms', SMS_INBOUND_WEBHOOK_URL, {
        From: '+15005550006',
        Body: 'STOP',
      });
      expect(res.status).toBe(200);
      expect(res.text).toBe('<Response></Response>');
      const repo = new SmsConsentRepository(database);
      const row = await repo.findByPhoneAndPurpose('+15005550006', SCHOLARMANCY_SMS_PURPOSE);
      expect(row?.revokedAt).toBeTruthy();
    });

    it('clears opt-out on START', async () => {
      const repo = new SmsConsentRepository(database);
      await repo.recordOptOut('+15005550006', SCHOLARMANCY_SMS_PURPOSE);
      const res = await signedPost(app, '/api/webhooks/twilio/sms', SMS_INBOUND_WEBHOOK_URL, {
        From: '+15005550006',
        Body: 'START',
      });
      expect(res.status).toBe(200);
      expect(res.text).toBe('<Response></Response>');
      const row = await repo.findByPhoneAndPurpose('+15005550006', SCHOLARMANCY_SMS_PURPOSE);
      expect(row?.revokedAt).toBeUndefined();
    });

    it('replies with HELP TwiML', async () => {
      const res = await signedPost(app, '/api/webhooks/twilio/sms', SMS_INBOUND_WEBHOOK_URL, {
        From: '+15005550006',
        Body: 'HELP',
      });
      expect(res.status).toBe(200);
      expect(res.text).toContain('Scholarmancy');
      expect(res.text).toContain('support@scholarmancy.com');
      const reply = /<Message>(.*)<\/Message>/.exec(res.text)![1]!.replace(/&amp;/g, '&');
      expect(reply.length).toBeLessThanOrEqual(160);
      expect(isGsm7(reply)).toBe(true);
    });

    it('records consent on YES that answers a confirmation request we sent', async () => {
      const repo = new SmsConsentRepository(database);
      await repo.markConfirmationSent('+15005550006', SCHOLARMANCY_SMS_PURPOSE);
      const res = await signedPost(app, '/api/webhooks/twilio/sms', SMS_INBOUND_WEBHOOK_URL, {
        From: '+15005550006',
        Body: 'YES',
      });
      expect(res.status).toBe(200);
      expect(await repo.hasActiveConsent('+15005550006', SCHOLARMANCY_SMS_PURPOSE)).toBe(true);
    });

    it('ignores YES from a number we never asked', async () => {
      const res = await signedPost(app, '/api/webhooks/twilio/sms', SMS_INBOUND_WEBHOOK_URL, {
        From: '+15005550016',
        Body: 'YES',
      });
      expect(res.status).toBe(200);
      const repo = new SmsConsentRepository(database);
      expect(await repo.hasActiveConsent('+15005550016', SCHOLARMANCY_SMS_PURPOSE)).toBe(false);
    });

    it('ignores YES from a number that replied STOP', async () => {
      const repo = new SmsConsentRepository(database);
      await repo.markConfirmationSent('+15005550017', SCHOLARMANCY_SMS_PURPOSE);
      await repo.recordOptOut('+15005550017', SCHOLARMANCY_SMS_PURPOSE);
      await signedPost(app, '/api/webhooks/twilio/sms', SMS_INBOUND_WEBHOOK_URL, {
        From: '+15005550017',
        Body: 'YES',
      });
      expect(await repo.hasActiveConsent('+15005550017', SCHOLARMANCY_SMS_PURPOSE)).toBe(false);
    });

    it('handles OptOutType=STOP', async () => {
      const res = await signedPost(app, '/api/webhooks/twilio/sms', SMS_INBOUND_WEBHOOK_URL, {
        From: '+15005550007',
        Body: '',
        OptOutType: 'STOP',
      });
      expect(res.status).toBe(200);
      const repo = new SmsConsentRepository(database);
      const row = await repo.findByPhoneAndPurpose('+15005550007', SCHOLARMANCY_SMS_PURPOSE);
      expect(row?.revokedAt).toBeTruthy();
    });

    it('clears opt-out on OptOutType=START', async () => {
      const repo = new SmsConsentRepository(database);
      await repo.recordOptOut('+15005550009', SCHOLARMANCY_SMS_PURPOSE);
      const res = await signedPost(app, '/api/webhooks/twilio/sms', SMS_INBOUND_WEBHOOK_URL, {
        From: '+15005550009',
        Body: '',
        OptOutType: 'START',
      });
      expect(res.status).toBe(200);
      expect(res.text).toBe('<Response></Response>');
      const row = await repo.findByPhoneAndPurpose('+15005550009', SCHOLARMANCY_SMS_PURPOSE);
      expect(row?.revokedAt).toBeUndefined();
    });

    it('replies with HELP TwiML for OptOutType=HELP', async () => {
      const res = await signedPost(app, '/api/webhooks/twilio/sms', SMS_INBOUND_WEBHOOK_URL, {
        From: '+15005550010',
        Body: '',
        OptOutType: 'HELP',
      });
      expect(res.status).toBe(200);
      expect(res.text).toContain('Scholarmancy');
      expect(res.text).toContain('support@scholarmancy.com');
    });
  });

  describe('POST /status', () => {
    it('returns 200 with valid status payload', async () => {
      await database.collection('communication_logs').insertOne({
        userId: 'u1',
        channel: 'sms',
        type: 'notification',
        subject: 'Test',
        content: 'Hello',
        recipientPhone: '+15005550001',
        status: 'sent',
        providerId: 'SM_TEST_123',
        triggeredBy: 'system',
        createdAt: new Date(),
      });

      const res = await signedPost(app, '/api/webhooks/twilio/status', SMS_STATUS_WEBHOOK_URL, {
        MessageSid: 'SM_TEST_123',
        MessageStatus: 'delivered',
      });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
    });

    it('does not apply side effects twice for duplicate MessageSid and MessageStatus', async () => {
      await database.collection('communication_logs').insertOne({
        userId: 'u1',
        channel: 'sms',
        type: 'notification',
        subject: 'Test',
        content: 'Hello',
        recipientPhone: '+15005550001',
        status: 'sent',
        providerId: 'SM_DEDUP_1',
        triggeredBy: 'system',
        createdAt: new Date(),
      });

      const fields = {
        MessageSid: 'SM_DEDUP_1',
        MessageStatus: 'delivered',
      };
      const first = await signedPost(
        app,
        '/api/webhooks/twilio/status',
        SMS_STATUS_WEBHOOK_URL,
        fields
      );
      expect(first.status).toBe(200);
      expect(first.body.success).toBe(true);
      expect(first.body.deduped).toBeUndefined();

      const logAfterFirst = await database
        .collection('communication_logs')
        .findOne({ providerId: 'SM_DEDUP_1' });
      const deliveredAtFirst = logAfterFirst?.['deliveredAt'];

      const second = await signedPost(
        app,
        '/api/webhooks/twilio/status',
        SMS_STATUS_WEBHOOK_URL,
        fields
      );
      expect(second.status).toBe(200);
      expect(second.body.success).toBe(true);
      expect(second.body.deduped).toBe(true);

      const logAfterSecond = await database
        .collection('communication_logs')
        .findOne({ providerId: 'SM_DEDUP_1' });
      expect(logAfterSecond?.['deliveredAt']).toEqual(deliveredAtFirst);
    });

    async function textSent(providerId: string): Promise<void> {
      await database.collection('communication_logs').insertOne({
        userId: 'u1',
        channel: 'sms',
        type: 'notification',
        subject: 'Test',
        content: 'Hello',
        recipientPhone: '+1***0001',
        status: 'sent',
        providerId,
        triggeredBy: 'system',
        createdAt: new Date(),
      });
    }

    it("keeps Twilio's error code with a text that did not arrive", async () => {
      await textSent('SM_UNDELIVERED_1');

      await signedPost(app, '/api/webhooks/twilio/status', SMS_STATUS_WEBHOOK_URL, {
        MessageSid: 'SM_UNDELIVERED_1',
        MessageStatus: 'undelivered',
        ErrorCode: '30003',
        ErrorMessage: 'Unreachable destination handset +15005550001',
      });

      const row = await database
        .collection('communication_logs')
        .findOne({ providerId: 'SM_UNDELIVERED_1' });
      expect(row).toMatchObject({ status: 'failed', failureReason: 'twilio_30003' });
      // Twilio's words can name the number: only the code is kept.
      expect(JSON.stringify(row)).not.toContain('5005550001');
    });

    it('never takes a delivered text back when a late "sent" or "queued" arrives', async () => {
      await textSent('SM_LATE_1');
      const post = (status: string): ReturnType<typeof signedPost> =>
        signedPost(app, '/api/webhooks/twilio/status', SMS_STATUS_WEBHOOK_URL, {
          MessageSid: 'SM_LATE_1',
          MessageStatus: status,
        });

      await post('delivered');
      await post('sent');
      await post('queued');

      const row = await database
        .collection('communication_logs')
        .findOne({ providerId: 'SM_LATE_1' });
      expect(row?.['status']).toBe('delivered');
      expect(row?.['deliveredAt']).toBeInstanceOf(Date);
    });

    it('records opt-out when ErrorCode is 21610', async () => {
      const res = await signedPost(app, '/api/webhooks/twilio/status', SMS_STATUS_WEBHOOK_URL, {
        MessageSid: 'SM_OPT',
        MessageStatus: 'failed',
        To: '+15005550008',
        ErrorCode: '21610',
      });
      expect(res.status).toBe(200);
      const repo = new SmsConsentRepository(database);
      const row = await repo.findByPhoneAndPurpose('+15005550008', SCHOLARMANCY_SMS_PURPOSE);
      expect(row?.revokedAt).toBeTruthy();
    });
  });
});
