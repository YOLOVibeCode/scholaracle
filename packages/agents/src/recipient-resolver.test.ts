import type { ISharedParent } from '@scholaracle/database';
import { resolveAllAlertRecipients } from './recipient-resolver';

let mockStudentInstance: {
  getAllAlertRecipients: (
    ownerEmail: string,
    ownerPhone?: string,
    ownerAccount?: { readonly texts: boolean }
  ) => readonly {
    readonly email: string;
    readonly phone?: string;
    readonly userId?: string;
    readonly channels: readonly ('email' | 'sms' | 'push')[];
    readonly alertTypes?: readonly string[];
    readonly isPrimary: boolean;
  }[];
  userId: { toString: () => string };
  alertEmail?: string;
} | null;
interface IMockAccount {
  email?: string;
  phone?: string;
  smsConsent?: boolean;
  preferences?: { notifications: { sms: boolean } };
}
let mockUserInstance: IMockAccount | null;
/** Accounts by user id, for the adults a student is shared with. Others: `mockUserInstance`. */
let mockUsersById: Map<string, IMockAccount | null>;
/** Numbers (E.164) with no consent on record, or with consent withdrawn. Every other number has it. */
let mockNoConsent: Set<string>;
/** What the consent records were asked about. */
let mockConsentAsked: Array<[string, string]>;

/** The owner's account with texts on: a number, the opt-in and the text switch. */
function ownerWithTexts(phone: string | undefined, email = 'owner@example.com'): IMockAccount {
  return { email, phone, smsConsent: true, preferences: { notifications: { sms: true } } };
}

jest.mock('@scholaracle/database', () => ({
  // The real rules for "this account has texts on" and what it says about texts.
  accountTextsOn:
    jest.requireActual<typeof import('@scholaracle/database')>('@scholaracle/database')
      .accountTextsOn,
  accountTexts:
    jest.requireActual<typeof import('@scholaracle/database')>('@scholaracle/database')
      .accountTexts,
  StudentRepository: jest.fn().mockImplementation(() => ({
    // A stand-in student shares with nobody unless it says so; a real Student is used as is.
    findById: jest
      .fn()
      .mockImplementation(() =>
        Promise.resolve(
          mockStudentInstance === null || 'sharedWith' in mockStudentInstance
            ? mockStudentInstance
            : { sharedWith: [], ...mockStudentInstance }
        )
      ),
  })),
  UserRepository: jest.fn().mockImplementation(() => ({
    findById: jest
      .fn()
      .mockImplementation((id: string) =>
        Promise.resolve(mockUsersById.has(id) ? mockUsersById.get(id) : mockUserInstance)
      ),
  })),
  SmsConsentRepository: jest.fn().mockImplementation(() => ({
    hasActiveConsent: jest.fn().mockImplementation((phone: string, purpose: string) => {
      mockConsentAsked.push([phone, purpose]);
      return Promise.resolve(!mockNoConsent.has(phone));
    }),
  })),
}));

describe('resolveAllAlertRecipients', () => {
  const db = {} as import('mongodb').Db;

  beforeEach(() => {
    mockStudentInstance = null;
    mockUserInstance = null;
    mockUsersById = new Map();
    mockNoConsent = new Set();
    mockConsentAsked = [];
  });

  it('should return empty array when student is not found', async () => {
    mockStudentInstance = null;
    const out = await resolveAllAlertRecipients('non-existent-id', db);
    expect(out).toEqual([]);
  });

  it('should return owner and accepted contacts with correct channels', async () => {
    mockUserInstance = ownerWithTexts('+15125550101');
    mockStudentInstance = {
      userId: { toString: () => 'owner-user-id' },
      getAllAlertRecipients: (ownerEmail: string, ownerPhone?: string) => [
        {
          email: ownerEmail,
          phone: ownerPhone,
          userId: 'owner-user-id',
          channels: ['email', 'sms'],
          isPrimary: true,
        },
        {
          email: 'contact@example.com',
          channels: ['email'],
          isPrimary: false,
        },
      ],
    };
    const out = await resolveAllAlertRecipients('student-id', db);
    expect(out).toHaveLength(2);
    expect(out[0]).toEqual({
      parentEmail: 'owner@example.com',
      parentPhone: '+15125550101',
      userId: 'owner-user-id',
      recipientType: 'parent',
    });
    expect(out[1]).toEqual({ parentEmail: 'contact@example.com', recipientType: 'parent' });
  });

  it("passes each person's delivery choice through, and leaves it out when unset", async () => {
    mockUserInstance = ownerWithTexts(undefined);
    mockStudentInstance = {
      userId: { toString: () => 'owner-user-id' },
      getAllAlertRecipients: (ownerEmail: string) => [
        {
          email: ownerEmail,
          userId: 'owner-user-id',
          channels: ['email'],
          delivery: 'digest',
          isPrimary: true,
        },
        { email: 'adult@example.com', userId: 'adult-id', channels: ['email'], isPrimary: false },
      ],
    };

    const out = await resolveAllAlertRecipients('student-id', db);

    expect(out[0]).toMatchObject({ parentEmail: 'owner@example.com', delivery: 'digest' });
    expect(out[1]).not.toHaveProperty('delivery');
  });

  it('should exclude recipient with no email or phone', async () => {
    mockUserInstance = { email: 'owner@example.com' };
    mockStudentInstance = {
      userId: { toString: () => 'owner-user-id' },
      getAllAlertRecipients: () => [
        {
          email: 'owner@example.com',
          userId: 'owner-user-id',
          channels: ['email'],
          isPrimary: true,
        },
        { email: '', phone: undefined, channels: ['sms'], isPrimary: false },
      ],
    };
    const out = await resolveAllAlertRecipients('student-id', db);
    expect(out).toHaveLength(1);
    expect(out[0]).toEqual({
      parentEmail: 'owner@example.com',
      userId: 'owner-user-id',
      recipientType: 'parent',
    });
  });

  it('should return only contacts that have at least one channel', async () => {
    mockUserInstance = { email: 'o@x.com' };
    mockStudentInstance = {
      userId: { toString: () => 'uid' },
      getAllAlertRecipients: () => [
        { email: 'o@x.com', userId: 'uid', channels: ['email'], isPrimary: true },
        { email: 'c@x.com', phone: '+15125550102', channels: ['email', 'sms'], isPrimary: false },
      ],
    };
    const out = await resolveAllAlertRecipients('student-id', db);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ recipientType: 'parent' });
    expect(out[1]).toEqual({
      parentEmail: 'c@x.com',
      parentPhone: '+15125550102',
      recipientType: 'parent',
    });
  });

  it('should include student alertEmail when returned by getAllAlertRecipients', async () => {
    mockUserInstance = { email: 'primary@example.com' };
    mockStudentInstance = {
      userId: { toString: () => 'owner-id' },
      alertEmail: 'student.one@exampleisd.net',
      getAllAlertRecipients: () => [
        {
          email: 'primary@example.com',
          userId: 'owner-id',
          channels: ['email'],
          isPrimary: true,
        },
        { email: 'secondary1@example.com', channels: ['email'], isPrimary: false },
        { email: 'secondary2@example.com', channels: ['email'], isPrimary: false },
        { email: 'student.one@exampleisd.net', channels: ['email'], isPrimary: false },
      ],
    };
    const out = await resolveAllAlertRecipients('student-id', db);
    expect(out).toHaveLength(4);
    expect(out[0]).toMatchObject({
      parentEmail: 'primary@example.com',
      userId: 'owner-id',
      recipientType: 'parent',
    });
    expect(out[1]).toEqual({
      parentEmail: 'secondary1@example.com',
      recipientType: 'parent',
    });
    expect(out[2]).toEqual({
      parentEmail: 'secondary2@example.com',
      recipientType: 'parent',
    });
    expect(out[3]).toEqual({
      parentEmail: 'student.one@exampleisd.net',
      recipientType: 'student',
    });
  });

  it('should tag owner and shared contacts as recipientType parent, student email as student', async () => {
    mockUserInstance = { email: 'owner@example.com', phone: '+15125550103' };
    mockStudentInstance = {
      userId: { toString: () => 'user-1' },
      alertEmail: 'student@school.edu',
      getAllAlertRecipients: () => [
        {
          email: 'owner@example.com',
          phone: '+15125550103',
          userId: 'user-1',
          channels: ['email', 'sms'],
          isPrimary: true,
        },
        { email: 'student@school.edu', channels: ['email'], isPrimary: false },
      ],
    };
    const out = await resolveAllAlertRecipients('student-id', db);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ recipientType: 'parent', parentEmail: 'owner@example.com' });
    expect(out[1]).toMatchObject({ recipientType: 'student', parentEmail: 'student@school.edu' });
  });

  describe('shared adults (sharing-spec §4.5)', () => {
    it('gives every accepted adult their userId and honours mixed channels incl. push', async () => {
      mockUserInstance = { email: 'owner@example.com', phone: '+15125550104' };
      mockStudentInstance = {
        userId: { toString: () => 'owner-id' },
        getAllAlertRecipients: (ownerEmail, ownerPhone) => [
          {
            email: ownerEmail,
            phone: ownerPhone,
            userId: 'owner-id',
            channels: ['email', 'push'],
            isPrimary: true,
          },
          {
            email: 'jess@example.com',
            userId: 'jess-id',
            channels: ['email', 'push'],
            isPrimary: false,
          },
          {
            email: 'tom@example.com',
            phone: '+15125550105',
            userId: 'tom-id',
            channels: ['sms'],
            isPrimary: false,
          },
        ],
      };
      const out = await resolveAllAlertRecipients('student-id', db);
      expect(out).toEqual([
        {
          parentEmail: 'owner@example.com',
          userId: 'owner-id',
          push: true,
          recipientType: 'parent',
        },
        { parentEmail: 'jess@example.com', userId: 'jess-id', push: true, recipientType: 'parent' },
        { parentPhone: '+15125550105', userId: 'tom-id', recipientType: 'parent' },
      ]);
    });

    it('keeps a push-only adult, drops one with no channels, and never pushes without an account', async () => {
      mockUserInstance = { email: 'owner@example.com' };
      mockStudentInstance = {
        userId: { toString: () => 'owner-id' },
        getAllAlertRecipients: () => [
          { email: 'owner@example.com', userId: 'owner-id', channels: ['email'], isPrimary: true },
          { email: 'push-only@example.com', userId: 'po-id', channels: ['push'], isPrimary: false },
          { email: 'silenced@example.com', userId: 'sil-id', channels: [], isPrimary: false },
          { email: 'no-account@example.com', channels: ['push'], isPrimary: false },
        ],
      };
      const out = await resolveAllAlertRecipients('student-id', db);
      expect(out).toEqual([
        { parentEmail: 'owner@example.com', userId: 'owner-id', recipientType: 'parent' },
        { userId: 'po-id', push: true, recipientType: 'parent' },
      ]);
    });

    it('passes a narrowed alertTypes list through and treats an empty list as all', async () => {
      mockUserInstance = { email: 'owner@example.com' };
      mockStudentInstance = {
        userId: { toString: () => 'owner-id' },
        getAllAlertRecipients: () => [
          {
            email: 'owner@example.com',
            userId: 'owner-id',
            channels: ['email'],
            alertTypes: [],
            isPrimary: true,
          },
          {
            email: 'jess@example.com',
            userId: 'jess-id',
            channels: ['email'],
            alertTypes: ['grade_drop', 'missing_assignment'],
            isPrimary: false,
          },
        ],
      };
      const out = await resolveAllAlertRecipients('student-id', db);
      expect(out[0]).not.toHaveProperty('alertTypes');
      expect(out[1]).toMatchObject({ alertTypes: ['grade_drop', 'missing_assignment'] });
    });
  });

  describe('a number is given only when it may be texted', () => {
    type Channel = 'email' | 'sms' | 'push';
    /** A household: the owner with these channels, and one more adult. */
    function household(
      ownerPhone: string | undefined,
      ownerChannels: readonly Channel[],
      other?: { phone?: string; channels: readonly Channel[] }
    ): void {
      mockUserInstance = ownerWithTexts(ownerPhone);
      mockStudentInstance = {
        userId: { toString: () => 'owner-id' },
        getAllAlertRecipients: (ownerEmail, phone) => [
          {
            email: ownerEmail,
            phone,
            userId: 'owner-id',
            channels: ownerChannels,
            isPrimary: true,
          },
          ...(other !== undefined
            ? [
                {
                  email: 'jess@example.com',
                  phone: other.phone,
                  userId: 'jess-id',
                  channels: other.channels,
                  isPrimary: false,
                },
              ]
            : []),
        ],
      };
    }

    it('gives the number as texts are sent to it, and asks about consent for texts from Scholarmancy', async () => {
      household('(512) 555-0106', ['email', 'sms']);

      const out = await resolveAllAlertRecipients('student-id', db);

      expect(out).toEqual([
        {
          parentEmail: 'owner@example.com',
          parentPhone: '+15125550106',
          userId: 'owner-id',
          recipientType: 'parent',
        },
      ]);
      expect(mockConsentAsked).toEqual([
        ['+15125550106', 'grade and assignment alerts and sign-in links'],
      ]);
    });

    it('gives no number that has no consent on record, or whose consent was withdrawn', async () => {
      household('+15125550107', ['email', 'sms'], {
        phone: '+15125550108',
        channels: ['email', 'sms'],
      });
      mockNoConsent.add('+15125550107');

      const out = await resolveAllAlertRecipients('student-id', db);

      // The owner still gets the email; the other adult, who consented, gets both.
      expect(out).toEqual([
        { parentEmail: 'owner@example.com', userId: 'owner-id', recipientType: 'parent' },
        {
          parentEmail: 'jess@example.com',
          parentPhone: '+15125550108',
          userId: 'jess-id',
          recipientType: 'parent',
        },
      ]);
    });

    it('leaves out a person who chose text only and may not be texted', async () => {
      household('+15125550109', ['email'], { phone: '+15125550110', channels: ['sms'] });
      mockNoConsent.add('+15125550110');

      const out = await resolveAllAlertRecipients('student-id', db);

      expect(out).toEqual([
        { parentEmail: 'owner@example.com', userId: 'owner-id', recipientType: 'parent' },
      ]);
    });

    it('gives no number for something that is not a phone number, and none for a blank', async () => {
      household('12345', ['email', 'sms'], { phone: '   ', channels: ['email', 'sms'] });

      const out = await resolveAllAlertRecipients('student-id', db);

      expect(out).toEqual([
        { parentEmail: 'owner@example.com', userId: 'owner-id', recipientType: 'parent' },
        { parentEmail: 'jess@example.com', userId: 'jess-id', recipientType: 'parent' },
      ]);
      expect(mockConsentAsked).toEqual([]);
    });

    it('does not ask about the number of a person who did not choose text', async () => {
      household('+15125550111', ['email', 'push']);

      const out = await resolveAllAlertRecipients('student-id', db);

      expect(out[0]).not.toHaveProperty('parentPhone');
      expect(mockConsentAsked).toEqual([]);
    });
  });

  describe('the text switch of the owner decides the texts of the owner', () => {
    type Channel = 'email' | 'sms' | 'push';
    const OWNER_PHONE = '+15125550112';
    const JESS_PHONE = '+15125550113';
    /** What the student model was told about the owner. */
    let told: Array<{ phone: string | undefined; account: { texts: boolean } | undefined }>;

    /**
     * A student as the model answers for it: it gives the owner text when it is told that
     * the account has texts on, unless `ownerChannels` says what it answers instead (an owner
     * who turned texts off for this student, or a model that did not look at the account).
     * Jess is another adult, on email and text.
     */
    function student(ownerChannels?: readonly Channel[]): void {
      told = [];
      mockStudentInstance = {
        userId: { toString: () => 'owner-id' },
        getAllAlertRecipients: (ownerEmail, phone, account) => {
          told.push({ phone, account });
          const byAccount: readonly Channel[] =
            account?.texts === true ? ['email', 'sms'] : ['email'];
          return [
            {
              email: ownerEmail,
              phone,
              userId: 'owner-id',
              channels: ownerChannels ?? byAccount,
              isPrimary: true,
            },
            {
              email: 'jess@example.com',
              phone: JESS_PHONE,
              userId: 'jess-id',
              channels: ['email', 'sms'],
              isPrimary: false,
            },
          ];
        },
      };
    }
    const ownerOf = (out: readonly { userId?: string }[]): unknown =>
      out.find((person) => person.userId === 'owner-id');
    const jess = {
      parentEmail: 'jess@example.com',
      parentPhone: JESS_PHONE,
      userId: 'jess-id',
      recipientType: 'parent',
    };

    it('texts an owner whose account has texts on, though they chose no text for the student', async () => {
      mockUserInstance = ownerWithTexts(OWNER_PHONE);
      student();

      const out = await resolveAllAlertRecipients('student-id', db);

      expect(told).toEqual([{ phone: OWNER_PHONE, account: { texts: true } }]);
      expect(ownerOf(out)).toEqual({
        parentEmail: 'owner@example.com',
        parentPhone: OWNER_PHONE,
        userId: 'owner-id',
        recipientType: 'parent',
      });
    });

    it.each([
      [
        'turned the text switch off',
        { smsConsent: true, preferences: { notifications: { sms: false } } },
      ],
      ['did not opt in', { smsConsent: false, preferences: { notifications: { sms: true } } }],
    ])(
      'does not text an owner who %s, even when text is among the channels for the student',
      async (_what, account) => {
        mockUserInstance = { email: 'owner@example.com', phone: OWNER_PHONE, ...account };

        student();
        const byAccount = await resolveAllAlertRecipients('student-id', db);
        student(['email', 'sms']);
        const withText = await resolveAllAlertRecipients('student-id', db);

        // The number of the owner is not handed on at all.
        expect(told).toEqual([{ phone: undefined, account: { texts: false } }]);
        for (const out of [byAccount, withText]) {
          expect(ownerOf(out)).toEqual({
            parentEmail: 'owner@example.com',
            userId: 'owner-id',
            recipientType: 'parent',
          });
          // Another adult has their own number and their own consent.
          expect(out).toContainEqual(jess);
        }
        expect(mockConsentAsked.map(([phone]) => phone)).toEqual([JESS_PHONE, JESS_PHONE]);
      }
    );

    it('does not text an owner who turned texts off for this student, with texts on for the account', async () => {
      mockUserInstance = ownerWithTexts(OWNER_PHONE);
      student(['email', 'push']);

      const out = await resolveAllAlertRecipients('student-id', db);

      expect(ownerOf(out)).toEqual({
        parentEmail: 'owner@example.com',
        userId: 'owner-id',
        push: true,
        recipientType: 'parent',
      });
    });

    it('treats a student whose owner account is gone as one with texts off', async () => {
      mockUserInstance = null;
      student();

      const out = await resolveAllAlertRecipients('student-id', db);

      expect(told).toEqual([{ phone: undefined, account: { texts: false } }]);
      expect(out).toContainEqual(jess);
    });
  });

  // An adult a student is shared with: their texts follow their own account, as the owner's do.
  describe("a shared adult's texts follow their own account", () => {
    const OWNER = '5f00000000000000000000a1';
    const ADULT = '5f00000000000000000000b2';
    const ADULT_ACCOUNT_PHONE = '+15125550170';
    const ROW_PHONE = '+15125550171';

    /** A real Student owned by an owner with texts off, shared with one adult. */
    function sharedWith(row: Partial<ISharedParent> = {}): void {
      mockUserInstance = { email: 'owner@example.com' };
      const RealStudent =
        jest.requireActual<typeof import('@scholaracle/database')>('@scholaracle/database').Student;
      // The real model, so the rule under test is the one delivery uses.
      mockStudentInstance = new RealStudent({
        userId: OWNER,
        name: 'Sam Example',
        sharedWith: [
          {
            userId: ADULT,
            email: 'adult@example.com',
            role: 'parent',
            status: 'accepted',
            invitedAt: new Date('2026-11-01T00:00:00Z'),
            acceptedAt: new Date('2026-11-02T00:00:00Z'),
            // What accepting an invitation writes when the inviter chose nothing.
            alertChannels: ['email', 'push'],
            ...row,
          },
        ],
      }) as unknown as typeof mockStudentInstance;
    }
    const adultOf = (
      out: Awaited<ReturnType<typeof resolveAllAlertRecipients>>
    ): (typeof out)[number] | undefined => out.find((r) => r.userId === ADULT);

    it('texts an adult with texts on at their account number, though their row never chose text', async () => {
      sharedWith();
      mockUsersById.set(ADULT, ownerWithTexts(ADULT_ACCOUNT_PHONE, 'adult@example.com'));

      const out = await resolveAllAlertRecipients('student-id', db);

      expect(adultOf(out)).toEqual({
        parentEmail: 'adult@example.com',
        parentPhone: ADULT_ACCOUNT_PHONE,
        userId: ADULT,
        push: true,
        recipientType: 'parent',
      });
      // Consent is asked for the number the text goes to, exactly as for the owner.
      expect(mockConsentAsked.map(([phone]) => phone)).toEqual([ADULT_ACCOUNT_PHONE]);
    });

    it('prefers the account number to a number on the row', async () => {
      sharedWith({ phone: ROW_PHONE, alertChannels: ['email', 'sms'] });
      mockUsersById.set(ADULT, ownerWithTexts(ADULT_ACCOUNT_PHONE, 'adult@example.com'));

      expect(adultOf(await resolveAllAlertRecipients('student-id', db))?.parentPhone).toBe(
        ADULT_ACCOUNT_PHONE
      );
    });

    it('does not text the adult about a student they turned texts off for', async () => {
      sharedWith({ textsOff: true });
      mockUsersById.set(ADULT, ownerWithTexts(ADULT_ACCOUNT_PHONE, 'adult@example.com'));

      const adult = adultOf(await resolveAllAlertRecipients('student-id', db));

      expect(adult).toMatchObject({ parentEmail: 'adult@example.com', push: true });
      expect(adult).not.toHaveProperty('parentPhone');
    });

    it('does not text an adult whose account has texts off, even with an old row number that has no consent', async () => {
      sharedWith({ phone: ROW_PHONE, alertChannels: ['email', 'sms'] });
      mockNoConsent.add(ROW_PHONE);
      mockUsersById.set(ADULT, { email: 'adult@example.com' });

      const adult = adultOf(await resolveAllAlertRecipients('student-id', db));

      expect(adult).toEqual({
        parentEmail: 'adult@example.com',
        userId: ADULT,
        recipientType: 'parent',
      });
    });

    it('does not text an adult whose account has a number with texts off, even when the row number has consent', async () => {
      sharedWith({ phone: ROW_PHONE, alertChannels: ['email', 'sms'] });
      mockUsersById.set(ADULT, {
        email: 'adult@example.com',
        phone: ADULT_ACCOUNT_PHONE,
        smsConsent: false,
        preferences: { notifications: { sms: false } },
      });

      expect(adultOf(await resolveAllAlertRecipients('student-id', db))).not.toHaveProperty(
        'parentPhone'
      );
    });

    it('keeps texting the row number an adult with no number on their account opted in on', async () => {
      sharedWith({ phone: ROW_PHONE, alertChannels: ['email', 'sms'] });
      mockUsersById.set(ADULT, { email: 'adult@example.com' });

      expect(adultOf(await resolveAllAlertRecipients('student-id', db))?.parentPhone).toBe(
        ROW_PHONE
      );
    });

    it('does not text the account number without consent on record', async () => {
      sharedWith();
      mockUsersById.set(ADULT, ownerWithTexts(ADULT_ACCOUNT_PHONE, 'adult@example.com'));
      mockNoConsent.add(ADULT_ACCOUNT_PHONE);

      expect(adultOf(await resolveAllAlertRecipients('student-id', db))).not.toHaveProperty(
        'parentPhone'
      );
    });

    it("leaves the owner's texts to the owner's account", async () => {
      sharedWith();
      mockUserInstance = ownerWithTexts('+15125550172');
      mockUsersById.set(ADULT, { email: 'adult@example.com' });

      const out = await resolveAllAlertRecipients('student-id', db);

      expect(out.find((r) => r.userId === OWNER)).toEqual({
        parentEmail: 'owner@example.com',
        parentPhone: '+15125550172',
        userId: OWNER,
        recipientType: 'parent',
      });
    });
  });
});
