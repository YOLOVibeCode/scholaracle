import { MongoClient, type Db } from 'mongodb';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { SERVER_AI_CONSENT_PURPOSE, SERVER_AI_CONSENT_TEXT_VERSION } from '@scholaracle/contracts';
import { ServerAiConsentRepository } from '../repositories/ServerAiConsentRepository/ServerAiConsentRepository';
import {
  serverAiConsentAllows,
  serverAiConsentedUserIds,
  serverAiConsentGate,
} from './serverAiConsent';

/**
 * AI on a child's data needs the switch on for every account involved: the child's account
 * owner and the person who sees the result. No row is off.
 */
describe('server AI consent for several accounts', () => {
  let mongoServer: MongoMemoryServer;
  let client: MongoClient;
  let database: Db;
  let repo: ServerAiConsentRepository;
  const OWNER = 'owner-account';
  const CO_PARENT = 'co-parent-account';

  async function turnOn(userId: string, consentTextVersion = SERVER_AI_CONSENT_TEXT_VERSION) {
    await repo.recordOptIn({
      userId,
      purpose: SERVER_AI_CONSENT_PURPOSE,
      consentTextVersion,
      source: 'jest',
    });
  }

  beforeAll(async () => {
    mongoServer = await MongoMemoryServer.create();
    client = new MongoClient(mongoServer.getUri());
    await client.connect();
    database = client.db('server_ai_consent_helper_test');
    repo = new ServerAiConsentRepository(database);
    await repo.ensureIndexes();
  });

  afterAll(async () => {
    await client.close();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await database.collection('consents').deleteMany({});
  });

  it('allows when every account has it on', async () => {
    await turnOn(OWNER);
    await turnOn(CO_PARENT);
    expect(await serverAiConsentAllows(database, [OWNER, CO_PARENT])).toBe(true);
  });

  it('is one check when the viewer is the owner', async () => {
    await turnOn(OWNER);
    expect(await serverAiConsentAllows(database, [OWNER, OWNER])).toBe(true);
  });

  it('refuses when the owner has it off', async () => {
    await turnOn(CO_PARENT);
    expect(await serverAiConsentAllows(database, [OWNER, CO_PARENT])).toBe(false);
  });

  it('refuses when the viewer has it off', async () => {
    await turnOn(OWNER);
    expect(await serverAiConsentAllows(database, [OWNER, CO_PARENT])).toBe(false);
  });

  it('refuses after the switch is turned off again', async () => {
    await turnOn(OWNER);
    await repo.recordRevoke(OWNER, SERVER_AI_CONSENT_PURPOSE);
    expect(await serverAiConsentAllows(database, [OWNER])).toBe(false);
  });

  it('refuses an empty list or an account it could not resolve', async () => {
    await turnOn(OWNER);
    expect(await serverAiConsentAllows(database, [])).toBe(false);
    expect(await serverAiConsentAllows(database, [OWNER, undefined])).toBe(false);
    expect(await serverAiConsentAllows(database, [OWNER, null])).toBe(false);
    expect(await serverAiConsentAllows(database, [OWNER, '  '])).toBe(false);
  });

  it('keeps counting a switch turned on under the earlier wording', async () => {
    await turnOn(OWNER, '2026-11-07');
    expect(await serverAiConsentAllows(database, [OWNER])).toBe(true);
  });

  it('lists which accounts have it on', async () => {
    await turnOn(OWNER);
    expect(await serverAiConsentedUserIds(database, [OWNER, CO_PARENT, OWNER, ''])).toEqual(
      new Set([OWNER])
    );
  });

  it('gives the same answer through the gate senders are handed', async () => {
    await turnOn(OWNER);
    const gate = serverAiConsentGate(database);
    expect(await gate.allows([OWNER])).toBe(true);
    expect(await gate.allows([OWNER, CO_PARENT])).toBe(false);
  });
});
