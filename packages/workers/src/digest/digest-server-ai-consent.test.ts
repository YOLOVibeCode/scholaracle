/**
 * Server AI consent for a digest email, against a real (in-memory) database: the account
 * the email goes to and the child's account owner must both have server AI on.
 */

import { MongoMemoryServer } from 'mongodb-memory-server';
import { MongoClient, type Db } from 'mongodb';
import { SERVER_AI_CONSENT_PURPOSE, SERVER_AI_CONSENT_TEXT_VERSION } from '@scholaracle/contracts';
import { ServerAiConsentRepository, StudentRepository } from '@scholaracle/database';
import { digestServerAiConsent } from './digest-server-ai-consent';

describe('digestServerAiConsent', () => {
  let mongo: MongoMemoryServer;
  let client: MongoClient;
  let db: Db;
  const ids = { owner: '', coParent: '', child: '' };

  async function addAdult(email: string): Promise<string> {
    const { insertedId } = await db.collection('users').insertOne({ email, name: 'Adult' });
    return insertedId.toString();
  }

  async function turnOn(userId: string): Promise<void> {
    await new ServerAiConsentRepository(db).recordOptIn({
      userId,
      purpose: SERVER_AI_CONSENT_PURPOSE,
      consentTextVersion: SERVER_AI_CONSENT_TEXT_VERSION,
      source: 'jest',
    });
  }

  function allows(recipientEmail: string, studentId?: string): Promise<boolean> {
    return digestServerAiConsent(db).allows({
      recipientEmail,
      ...(studentId !== undefined ? { studentId } : {}),
    });
  }

  beforeAll(async () => {
    mongo = await MongoMemoryServer.create();
    client = new MongoClient(mongo.getUri());
    await client.connect();
    db = client.db('digest_server_ai_consent_test');
  });

  afterAll(async () => {
    await client.close();
    await mongo.stop();
  });

  beforeEach(async () => {
    await db.dropDatabase();
    ids.owner = await addAdult('owner@example.com');
    ids.coParent = await addAdult('coparent@example.com');
    const child = await new StudentRepository(db).create({
      userId: ids.owner,
      name: 'Child',
      grade: 8,
      studentId: 'digest-consent-child',
    });
    ids.child = child._id?.toString() ?? '';
  });

  it('allows when the owner reads the digest of their own child with server AI on', async () => {
    await turnOn(ids.owner);
    expect(await allows('owner@example.com', ids.child)).toBe(true);
  });

  it('allows a co-parent only when the co-parent and the owner both have it on', async () => {
    await turnOn(ids.owner);
    await turnOn(ids.coParent);
    expect(await allows('coparent@example.com', ids.child)).toBe(true);
  });

  it('refuses when the owner has it off', async () => {
    await turnOn(ids.coParent);
    expect(await allows('coparent@example.com', ids.child)).toBe(false);
  });

  it('refuses when the recipient has it off, even when the owner has it on', async () => {
    // A digest sent from the child's page is kept under the owner's id: the address decides.
    await turnOn(ids.owner);
    expect(await allows('coparent@example.com', ids.child)).toBe(false);
  });

  it('finds the recipient by address whatever its case', async () => {
    await turnOn(ids.owner);
    await turnOn(ids.coParent);
    expect(await allows('  CoParent@Example.com ', ids.child)).toBe(true);
  });

  it('refuses an address with no account', async () => {
    await turnOn(ids.owner);
    expect(await allows('nobody@example.com', ids.child)).toBe(false);
  });

  it('refuses an email about no particular child, or a child it cannot read', async () => {
    await turnOn(ids.owner);
    expect(await allows('owner@example.com')).toBe(false);
    expect(await allows('owner@example.com', 'not-an-object-id')).toBe(false);
    expect(await allows('owner@example.com', '507f1f77bcf86cd799439011')).toBe(false);
  });
});
