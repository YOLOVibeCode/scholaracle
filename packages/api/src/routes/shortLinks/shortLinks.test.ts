/**
 * GET /api/short-links/:code/resolve: where a tap on a short link in a text goes, and the
 * one-time sign-in it may carry (consumed through POST /api/auth/magic like every magic link).
 */
import { createHash } from 'node:crypto';
import request from 'supertest';
import express, { type Express } from 'express';
import { MongoClient, ObjectId, type Db } from 'mongodb';
import { AuthService } from '@scholaracle/auth';
import {
  SHORT_LINK_LIFETIME_DAYS,
  SHORT_LINK_RESOLVE_RESPONSE_KEYS,
  isSafeRelativePath,
} from '@scholaracle/contracts';
import { ShortLinkRepository, ShortLinkService, UserRepository } from '@scholaracle/database';
import { createErrorHandler } from '../../middleware/errorHandler';
import { MemoryRateLimiter } from '../../middleware/rateLimit';
import { ShortLinkResolver } from '../../services/shortLinks/ShortLinkResolver';
import { authRouter } from '../auth/auth';
import { SHORT_LINK_RESOLVE_LIMIT, shortLinksRouter } from './shortLinks';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const BASE_URL = 'http://web.test';
const TARGET = '/dashboard/students/5f0000000000000000000001?board=needs_attention#action-board';

function sha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

/** The pieces of a `/login?magic=…&redirect=…` answer (the web sign-in, not the app's /magic). */
function magicParts(redirect: string): { token: string; redirect: string } {
  const parsed = new URL(redirect, BASE_URL);
  expect(parsed.origin).toBe(BASE_URL);
  expect(parsed.pathname).toBe('/login');
  return {
    token: parsed.searchParams.get('magic') ?? '',
    redirect: parsed.searchParams.get('redirect') ?? '',
  };
}

describe('short links: resolve and sign in', () => {
  jest.setTimeout(60_000);

  let client: MongoClient;
  let database: Db;
  let app: Express;
  let authService: AuthService;
  let users: UserRepository;
  /** What the resolver reads as "now". Real time, so the minted tokens are valid for /magic. */
  let clock: Date;
  let ownerId: string;
  let coParentId: string;

  function buildApp(
    limiter = new MemoryRateLimiter(),
    rateLimit: { windowMs: number; max: number } = SHORT_LINK_RESOLVE_LIMIT
  ): Express {
    const built = express();
    built.use(express.json());
    built.use(
      '/api/short-links',
      shortLinksRouter({
        database,
        baseUrl: BASE_URL,
        resolver: new ShortLinkResolver({ database, baseUrl: BASE_URL, now: () => clock }),
        limiter,
        rateLimit,
      })
    );
    built.use('/api/auth', authRouter({ database, authService, baseUrl: BASE_URL }));
    built.use(createErrorHandler({ isProduction: false }));
    return built;
  }

  beforeAll(async () => {
    client = new MongoClient(process.env['MONGODB_URI'] ?? 'mongodb://localhost:27017');
    await client.connect();
    database = client.db('scholaracle_short_links_api_test');
    await database.dropDatabase();
    await new ShortLinkRepository(database).ensureIndexes();
    authService = new AuthService(database, 'short-links-test-secret');
    users = new UserRepository(database);
  });

  afterAll(async () => {
    await database.dropDatabase();
    await client.close();
  });

  beforeEach(async () => {
    await Promise.all(
      ['users', 'short_links', 'magic_login_tokens', 'refresh_tokens'].map((name) =>
        database.collection(name).deleteMany({})
      )
    );
    clock = new Date();
    const owner = await authService.register('owner.shortlink@example.com', 'password123', 'Dana');
    const coParent = await authService.register(
      'coparent.shortlink@example.com',
      'password123',
      'Remy'
    );
    if (!owner.user?.id || !coParent.user?.id) throw new Error('register failed');
    ownerId = owner.user.id;
    coParentId = coParent.user.id;
    app = buildApp();
  });

  async function linkFor(
    recipientUserId: string,
    options: { signIn?: boolean; madeAgoMs?: number; targetPath?: string } = {}
  ): Promise<string> {
    const made = new Date(clock.getTime() - (options.madeAgoMs ?? 0));
    const created = await new ShortLinkService({
      database,
      webOrigin: BASE_URL,
      now: () => made,
    }).createShortLink({
      recipientUserId,
      targetPath: options.targetPath ?? TARGET,
      kind: 'text_summary',
      signIn: options.signIn ?? true,
    });
    return created.code;
  }

  async function resolve(code: string): Promise<request.Response> {
    return request(app).get(`/api/short-links/${code}/resolve`);
  }

  async function tokensStored(): Promise<number> {
    return database.collection('magic_login_tokens').countDocuments();
  }

  it('answers 404 for an unknown or malformed code, and never caches', async () => {
    const unknown = await resolve('Zz9Zz9Zz9Z');
    expect(unknown.status).toBe(404);
    expect(unknown.headers['cache-control']).toBe('no-store');
    expect((await resolve('short')).status).toBe(404);
    expect((await resolve('..%2F..%2Fx')).status).toBe(404);
  });

  it('first tap within 24 h: a one-time sign-in for the recipient, then the target', async () => {
    const code = await linkFor(ownerId, { madeAgoMs: 23 * HOUR_MS });
    const res = await resolve(code);

    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(Object.keys(res.body as object).sort()).toEqual([...SHORT_LINK_RESOLVE_RESPONSE_KEYS]);
    const body = res.body as { redirect: string };
    expect(isSafeRelativePath(body.redirect)).toBe(true);
    const parts = magicParts(body.redirect);
    expect(parts.redirect).toBe(TARGET);
    expect(parts.token.length).toBeGreaterThanOrEqual(43);

    const signedIn = await request(app).post('/api/auth/magic').send({ token: parts.token });
    expect(signedIn.status).toBe(200);
    expect(signedIn.body.user.id).toBe(ownerId);
    // The same session any magic link makes (cookies too, where a refresh-token store is set).
    expect(typeof signedIn.body.token).toBe('string');
    expect(await authService.verifyToken(signedIn.body.token as string)).toMatchObject({
      userId: ownerId,
      role: 'parent',
    });

    // The token works once.
    const again = await request(app).post('/api/auth/magic').send({ token: parts.token });
    expect(again.status).toBe(401);
  });

  it('only ever signs in its own recipient', async () => {
    const forCoParent = await linkFor(coParentId);
    const { token } = magicParts((await resolve(forCoParent)).body.redirect);
    const signedIn = await request(app).post('/api/auth/magic').send({ token });
    expect(signedIn.body.user.id).toBe(coParentId);
    expect(signedIn.body.user.id).not.toBe(ownerId);

    const stored = await database.collection('magic_login_tokens').findOne({});
    expect(stored?.['kind']).toBe('parentLink');
    expect(stored?.['userId']?.toString()).toBe(coParentId);
  });

  it('second tap after the sign-in was used: the plain target, no new token', async () => {
    const code = await linkFor(ownerId);
    expect((await resolve(code)).body.redirect).toMatch(/^\/login\?magic=/);
    expect(await tokensStored()).toBe(1);

    const second = await resolve(code);
    expect(second.status).toBe(200);
    expect(second.body).toEqual({ redirect: TARGET });
    expect(await tokensStored()).toBe(1);
  });

  it('two taps at the same moment get one sign-in between them', async () => {
    const code = await linkFor(ownerId);
    const answers = await Promise.all([resolve(code), resolve(code), resolve(code)]);
    const withToken = answers.filter((a) => String(a.body.redirect).startsWith('/login?magic='));
    expect(withToken).toHaveLength(1);
    expect(await tokensStored()).toBe(1);
  });

  it('after 24 h: the plain target, no token', async () => {
    const code = await linkFor(ownerId, { madeAgoMs: 24 * HOUR_MS });
    expect((await resolve(code)).body).toEqual({ redirect: TARGET });
    expect(await tokensStored()).toBe(0);
  });

  it('within 30 days the link still opens its page; after 30 days it is unknown', async () => {
    const old = await linkFor(ownerId, { madeAgoMs: SHORT_LINK_LIFETIME_DAYS * DAY_MS - HOUR_MS });
    expect((await resolve(old)).body).toEqual({ redirect: TARGET });

    const expired = await linkFor(ownerId, { madeAgoMs: SHORT_LINK_LIFETIME_DAYS * DAY_MS });
    expect((await resolve(expired)).status).toBe(404);
    expect(await tokensStored()).toBe(0);
  });

  it('a link made without sign-in opens the target only', async () => {
    const code = await linkFor(ownerId, { signIn: false });
    expect((await resolve(code)).body).toEqual({ redirect: TARGET });
    expect(await tokensStored()).toBe(0);
  });

  it('a suspended recipient gets no token', async () => {
    const code = await linkFor(ownerId);
    await users.update(ownerId, { isSuspended: true });
    expect((await resolve(code)).body).toEqual({ redirect: TARGET });
    expect(await tokensStored()).toBe(0);
  });

  it('a deleted recipient gets no token', async () => {
    const code = await linkFor(ownerId);
    await database.collection('users').deleteOne({ _id: new ObjectId(ownerId) });
    expect((await resolve(code)).body).toEqual({ redirect: TARGET });
    expect(await tokensStored()).toBe(0);
  });

  it("a child's account is never signed in by a short link", async () => {
    const passwordHash = await UserRepository.hashPassword('password123');
    const child = await users.create({
      email: 'kid.shortlink@example.com',
      passwordHash,
      name: 'Kit',
      role: 'student',
      studentId: new ObjectId().toString(),
    });
    const code = await linkFor(child._id!.toString());
    expect((await resolve(code)).body).toEqual({ redirect: TARGET });
    expect(await tokensStored()).toBe(0);
  });

  it('never stores the token with the link, and stores the sign-in token only hashed', async () => {
    const code = await linkFor(ownerId);
    const { token } = magicParts((await resolve(code)).body.redirect);

    const link = await database.collection('short_links').findOne({ code });
    expect(link).not.toBeNull();
    expect(Object.keys(link ?? {}).some((key) => /token/i.test(key))).toBe(false);
    expect(JSON.stringify(link)).not.toContain(token);
    expect(link?.['signInUsedAt']).toBeInstanceOf(Date);
    expect(link?.['clicks']).toBe(1);

    const stored = await database.collection('magic_login_tokens').findOne({});
    expect(stored?.['tokenHash']).toBe(sha256(token));
    expect(JSON.stringify(stored)).not.toContain(token);
    expect((stored?.['expiresAt'] as Date).getTime() - clock.getTime()).toBe(24 * HOUR_MS);
  });

  it('a stored target that is not a safe path is treated as unknown', async () => {
    const code = await linkFor(ownerId);
    await database
      .collection('short_links')
      .updateOne({ code }, { $set: { targetPath: '//evil.example/x' } });
    expect((await resolve(code)).status).toBe(404);
    expect(await tokensStored()).toBe(0);
  });

  it('is rate-limited per visitor address', async () => {
    app = buildApp(new MemoryRateLimiter(), { windowMs: 60_000, max: 3 });
    const code = await linkFor(ownerId, { signIn: false });
    const from = (ip: string): request.Test =>
      request(app).get(`/api/short-links/${code}/resolve`).set('X-Forwarded-For', ip);

    for (let i = 0; i < 3; i += 1) expect((await from('203.0.113.7')).status).toBe(200);
    const limited = await from('203.0.113.7');
    expect(limited.status).toBe(429);
    expect(limited.headers['x-ratelimit-limit']).toBe('3');
    // Another visitor is not held back by the first.
    expect((await from('198.51.100.9')).status).toBe(200);
  });

  it('limits by default, as the server mounts it (30 a minute)', async () => {
    const plain = express();
    plain.use('/api/short-links', shortLinksRouter({ database, baseUrl: BASE_URL }));
    plain.use(createErrorHandler({ isProduction: false }));
    const res = await request(plain).get('/api/short-links/Zz9Zz9Zz9Z/resolve');
    expect(res.status).toBe(404);
    expect(res.headers['x-ratelimit-limit']).toBe(String(SHORT_LINK_RESOLVE_LIMIT.max));
    expect(SHORT_LINK_RESOLVE_LIMIT).toEqual({ windowMs: 60_000, max: 30 });
  });
});
