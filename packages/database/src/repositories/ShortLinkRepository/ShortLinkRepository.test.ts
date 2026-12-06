import { MongoClient, ObjectId, type Db } from 'mongodb';
import {
  SHORT_LINK_CODE_ALPHABET,
  SHORT_LINK_LIFETIME_DAYS,
  ValidationError,
  isShortLinkCode,
} from '@scholaracle/contracts';
import { ShortLinkRepository } from './ShortLinkRepository';
import {
  ShortLinkService,
  shortLinkWebOrigin,
  type ICreateShortLinkInput,
} from './ShortLinkService';
import { generateShortLinkCode } from './shortLinkCode';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const TARGET = '/dashboard/students/5f0000000000000000000001?board=needs_attention#action-board';

describe('short links (database)', () => {
  let client: MongoClient;
  let database: Db;
  let repository: ShortLinkRepository;
  const recipientUserId = new ObjectId().toString();

  beforeAll(async () => {
    const uri = process.env['MONGODB_URI'] ?? 'mongodb://localhost:27017';
    client = new MongoClient(uri);
    await client.connect();
    database = client.db('scholaracle_short_links_test');
    repository = new ShortLinkRepository(database);
    await database.collection('short_links').deleteMany({});
    await repository.ensureIndexes();
  });

  afterAll(async () => {
    await database.dropDatabase();
    await client.close();
  });

  beforeEach(async () => {
    await database.collection('short_links').deleteMany({});
  });

  function service(now: Date, generateCode?: () => string): ShortLinkService {
    return new ShortLinkService({
      database,
      webOrigin: 'https://web.test/',
      now: () => now,
      ...(generateCode ? { generateCode } : {}),
    });
  }

  describe('generateShortLinkCode', () => {
    it('makes 10 base62 characters, different each time', () => {
      const codes = new Set(Array.from({ length: 200 }, () => generateShortLinkCode()));
      expect(codes.size).toBe(200);
      for (const code of codes) expect(isShortLinkCode(code)).toBe(true);
    });

    it('throws away bytes that would bias the alphabet', () => {
      // 248..255 would fold onto the first 8 characters; they must be skipped.
      const random = (size: number): Buffer =>
        Buffer.from(Array.from({ length: size }, (_, i) => (i < 5 ? 250 : 61)));
      expect(generateShortLinkCode(random)).toBe(SHORT_LINK_CODE_ALPHABET[61]!.repeat(10));
      // Kept, 250 would become "2" (250 % 62 = 2); no digit may appear.
      expect(generateShortLinkCode(random)).not.toMatch(/[0-9]/);
    });
  });

  describe('ShortLinkService.createShortLink', () => {
    it('stores the link for 30 days and returns its /s/ URL on the web origin', async () => {
      const now = new Date('2026-12-01T18:00:00.000Z');
      const created = await service(now).createShortLink({
        recipientUserId,
        targetPath: TARGET,
        kind: 'text_summary',
        signIn: true,
      });

      expect(isShortLinkCode(created.code)).toBe(true);
      expect(created.url).toBe(`https://web.test/s/${created.code}`);
      expect(created.expiresAt.getTime() - now.getTime()).toBe(SHORT_LINK_LIFETIME_DAYS * DAY_MS);

      const doc = await database.collection('short_links').findOne({ code: created.code });
      expect(doc).toMatchObject({
        code: created.code,
        targetPath: TARGET,
        recipientUserId: new ObjectId(recipientUserId),
        kind: 'text_summary',
        signIn: true,
        createdAt: now,
        expiresAt: created.expiresAt,
        clicks: 0,
      });
    });

    it('never stores a token: the row has exactly the link fields', async () => {
      const created = await service(new Date()).createShortLink({
        recipientUserId,
        targetPath: TARGET,
        kind: 'alert',
        signIn: true,
      });
      const doc = await database.collection('short_links').findOne({ code: created.code });
      expect(Object.keys(doc ?? {}).sort()).toEqual(
        [
          '_id',
          'clicks',
          'code',
          'createdAt',
          'expiresAt',
          'kind',
          'recipientUserId',
          'signIn',
          'targetPath',
        ].sort()
      );
      expect(JSON.stringify(doc)).not.toMatch(/token/i);
    });

    it('draws another code when one is taken', async () => {
      const now = new Date();
      const codes = ['AAAAAAAAAA', 'AAAAAAAAAA', 'BBBBBBBBBB'];
      const make = service(now, () => codes.shift()!);
      const first = await make.createShortLink({
        recipientUserId,
        targetPath: '/dashboard',
        kind: 'alert',
        signIn: false,
      });
      const second = await make.createShortLink({
        recipientUserId,
        targetPath: '/dashboard',
        kind: 'alert',
        signIn: false,
      });
      expect([first.code, second.code]).toEqual(['AAAAAAAAAA', 'BBBBBBBBBB']);
    });

    it('gives up after a few clashes instead of looping', async () => {
      const make = service(new Date(), () => 'CCCCCCCCCC');
      const input = {
        recipientUserId,
        targetPath: '/dashboard',
        kind: 'alert',
        signIn: false,
      } as const;
      await make.createShortLink(input);
      await expect(make.createShortLink(input)).rejects.toMatchObject({ code: 11000 });
    });

    it.each([
      ['an absolute URL', 'https://evil.example/x'],
      ['a protocol-relative URL', '//evil.example'],
      ['javascript:', 'javascript:alert(1)'],
      ['a backslash', '/\\evil.example'],
      ['a relative word', 'dashboard'],
      ['another short link', '/s/Ab3xK9pQ2z'],
      ['a dot-dot segment', '/dashboard/../admin'],
    ])('refuses a target that is %s', async (_label, targetPath) => {
      await expect(
        service(new Date()).createShortLink({
          recipientUserId,
          targetPath,
          kind: 'text_summary',
          signIn: true,
        })
      ).rejects.toBeInstanceOf(ValidationError);
      expect(await database.collection('short_links').countDocuments()).toBe(0);
    });

    it('refuses a missing recipient, an unknown kind and a non-boolean signIn', async () => {
      const make = service(new Date());
      const base: ICreateShortLinkInput = {
        recipientUserId,
        targetPath: '/dashboard',
        kind: 'alert',
        signIn: true,
      };
      const bad = (fields: Record<string, unknown>): ICreateShortLinkInput =>
        ({ ...base, ...fields }) as unknown as ICreateShortLinkInput;
      await expect(make.createShortLink(bad({ recipientUserId: 'nobody' }))).rejects.toBeInstanceOf(
        ValidationError
      );
      await expect(make.createShortLink(bad({ kind: 'newsletter' }))).rejects.toBeInstanceOf(
        ValidationError
      );
      await expect(make.createShortLink(bad({ signIn: 'yes' }))).rejects.toBeInstanceOf(
        ValidationError
      );
    });
  });

  describe('ShortLinkRepository', () => {
    async function linkMadeAt(createdAt: Date, signIn = true): Promise<string> {
      const created = await service(createdAt).createShortLink({
        recipientUserId,
        targetPath: TARGET,
        kind: 'missing_summary',
        signIn,
      });
      return created.code;
    }

    it('counts taps on a live link', async () => {
      const made = new Date('2026-12-01T18:00:00.000Z');
      const code = await linkMadeAt(made);
      const tap = new Date(made.getTime() + HOUR_MS);
      await repository.recordClick(code, tap);
      const after = await repository.recordClick(code, new Date(tap.getTime() + 1000));
      expect(after?.clicks).toBe(2);
      expect(after?.lastClickedAt?.getTime()).toBe(tap.getTime() + 1000);
    });

    it('treats a link past its 30 days as unknown, and counts nothing', async () => {
      const made = new Date('2026-10-01T18:00:00.000Z');
      const code = await linkMadeAt(made);
      const later = new Date(made.getTime() + SHORT_LINK_LIFETIME_DAYS * DAY_MS + 1);
      expect(await repository.recordClick(code, later)).toBeNull();
      expect(await repository.findActiveByCode(code, later)).toBeNull();
      expect((await repository.findActiveByCode(code, made))?.clicks).toBe(0);
    });

    it('hands out the sign-in once', async () => {
      const made = new Date('2026-12-01T18:00:00.000Z');
      const code = await linkMadeAt(made);
      const tap = new Date(made.getTime() + HOUR_MS);
      const claims = await Promise.all([
        repository.claimSignIn(code, tap),
        repository.claimSignIn(code, tap),
        repository.claimSignIn(code, tap),
      ]);
      expect(claims.filter(Boolean)).toHaveLength(1);
      expect((await repository.findActiveByCode(code, tap))?.signInUsedAt?.getTime()).toBe(
        tap.getTime()
      );
    });

    it('hands out no sign-in 24 h after the link was made', async () => {
      const made = new Date('2026-12-01T18:00:00.000Z');
      const code = await linkMadeAt(made);
      expect(await repository.claimSignIn(code, new Date(made.getTime() + 24 * HOUR_MS))).toBe(
        false
      );
      expect(await repository.claimSignIn(code, new Date(made.getTime() + 24 * HOUR_MS - 1))).toBe(
        true
      );
    });

    it('hands out no sign-in for a link made without one', async () => {
      const made = new Date();
      const code = await linkMadeAt(made, false);
      expect(await repository.claimSignIn(code, made)).toBe(false);
    });
  });

  describe('shortLinkWebOrigin', () => {
    it('reads the same settings the text senders read, without a trailing slash', () => {
      expect(shortLinkWebOrigin({ BASE_URL: 'https://a.test/' })).toBe('https://a.test');
      expect(shortLinkWebOrigin({ WEB_URL: 'https://b.test' })).toBe('https://b.test');
      expect(shortLinkWebOrigin({ NEXT_PUBLIC_APP_URL: 'https://c.test' })).toBe('https://c.test');
      expect(shortLinkWebOrigin({})).toBe('https://scholarmancy.com');
    });
  });
});
