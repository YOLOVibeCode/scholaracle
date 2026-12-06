import {
  Student,
  DEFAULT_OWNER_ALERT_CHANNELS,
  DEFAULT_SHARED_ALERT_CHANNELS,
  effectiveOwnerAlertPrefs,
  effectiveSharedAlertPrefs,
  ownerTextsOffAfterSave,
  sharedTextNumber,
  sharedTextsOffAfterSave,
  type IAccountTexts,
  type IOwnerAlertPrefs,
  type ISharedParent,
  type SharedAlertChannel,
} from './Student';
import type { ObjectId } from 'mongodb';

describe('Student', () => {
  describe('constructor', () => {
    it('should create student with required fields', () => {
      // Arrange
      const data = {
        userId: 'user-123',
        name: 'Jane Doe',
      };

      // Act
      const student = new Student(data);

      // Assert
      expect(student.userId).toBe('user-123');
      expect(student.name).toBe('Jane Doe');
    });

    it('should set optional fields when provided', () => {
      // Arrange
      const data = {
        userId: 'user-123',
        name: 'Jane Doe',
        grade: 10,
        studentId: 'STU-456',
      };

      // Act
      const student = new Student(data);

      // Assert
      expect(student.grade).toBe(10);
      expect(student.studentId).toBe('STU-456');
    });

    it('should leave optional fields undefined when not provided', () => {
      // Arrange
      const data = {
        userId: 'user-123',
        name: 'Jane Doe',
      };

      // Act
      const student = new Student(data);

      // Assert
      expect(student.grade).toBeUndefined();
      expect(student.studentId).toBeUndefined();
      expect(student.stats).toBeUndefined();
      expect(student.studentLogin).toBeUndefined();
    });

    it('stores studentLogin with showGrades defaulting to false', () => {
      const createdAt = new Date('2026-08-25T12:00:00Z');
      const student = new Student({
        userId: 'user-123',
        name: 'Jane Doe',
        studentLogin: {
          userId: 'emma-user-id',
          showGrades: false,
          createdAt,
        },
      });

      expect(student.studentLogin).toEqual({
        userId: 'emma-user-id',
        showGrades: false,
        createdAt,
      });
    });

    it('treats omitted showGrades as false and keeps provisionedByUserId', () => {
      const createdAt = new Date('2026-08-25T12:00:00Z');
      const student = new Student({
        userId: 'user-123',
        name: 'Jane Doe',
        studentLogin: {
          userId: 'emma-user-id',
          createdAt,
          provisionedByUserId: 'parent-owner-id',
        },
      });

      expect(student.studentLogin?.showGrades).toBe(false);
      expect(student.studentLogin?.provisionedByUserId).toBe('parent-owner-id');
    });

    it('should set dataSources to empty array by default', () => {
      // Arrange
      const data = {
        userId: 'user-123',
        name: 'Jane Doe',
      };

      // Act
      const student = new Student(data);

      // Assert
      expect(student.dataSources).toEqual([]);
    });

    it('should set createdAt to current date by default', () => {
      // Arrange
      const before = new Date();
      const data = {
        userId: 'user-123',
        name: 'Jane Doe',
      };

      // Act
      const student = new Student(data);
      const after = new Date();

      // Assert
      expect(student.createdAt.getTime()).toBeGreaterThanOrEqual(before.getTime());
      expect(student.createdAt.getTime()).toBeLessThanOrEqual(after.getTime());
    });

    it('should set updatedAt to current date by default', () => {
      // Arrange
      const before = new Date();
      const data = {
        userId: 'user-123',
        name: 'Jane Doe',
      };

      // Act
      const student = new Student(data);
      const after = new Date();

      // Assert
      expect(student.updatedAt.getTime()).toBeGreaterThanOrEqual(before.getTime());
      expect(student.updatedAt.getTime()).toBeLessThanOrEqual(after.getTime());
    });

    it('should use provided dataSources', () => {
      // Arrange
      const dataSources = [
        {
          id: 'ds-1',
          pluginId: 'canvas',
          enabled: true,
        },
        {
          id: 'ds-2',
          pluginId: 'powerschool',
          enabled: false,
        },
      ];
      const data = {
        userId: 'user-123',
        name: 'Jane Doe',
        dataSources,
      };

      // Act
      const student = new Student(data);

      // Assert
      expect(student.dataSources).toEqual(dataSources);
      expect(student.dataSources).toHaveLength(2);
    });

    it('should use provided stats', () => {
      // Arrange
      const stats = {
        currentGPA: 3.8,
        totalAssignments: 42,
        missingAssignments: 2,
        onTimeRate: 0.95,
        lastUpdated: new Date('2024-06-15'),
      };
      const data = {
        userId: 'user-123',
        name: 'Jane Doe',
        stats,
      };

      // Act
      const student = new Student(data);

      // Assert
      expect(student.stats).toEqual(stats);
    });

    it('should use provided createdAt', () => {
      // Arrange
      const createdAt = new Date('2024-01-01');
      const data = {
        userId: 'user-123',
        name: 'Jane Doe',
        createdAt,
      };

      // Act
      const student = new Student(data);

      // Assert
      expect(student.createdAt).toEqual(createdAt);
    });

    it('should use provided updatedAt', () => {
      // Arrange
      const updatedAt = new Date('2024-06-01');
      const data = {
        userId: 'user-123',
        name: 'Jane Doe',
        updatedAt,
      };

      // Act
      const student = new Student(data);

      // Assert
      expect(student.updatedAt).toEqual(updatedAt);
    });

    it('should accept ObjectId for _id', () => {
      // Arrange
      const mockId = { toString: () => 'student-obj-123' } as unknown as ObjectId;
      const data = {
        userId: 'user-123',
        name: 'Jane Doe',
      };

      // Act
      const student = new Student(data, mockId);

      // Assert
      expect(student._id).toBe(mockId);
    });

    it('should accept ObjectId for userId', () => {
      // Arrange
      const mockUserId = { toString: () => 'user-obj-456' } as unknown as ObjectId;
      const data = {
        userId: mockUserId,
        name: 'Jane Doe',
      };

      // Act
      const student = new Student(data);

      // Assert
      expect(student.userId).toBe(mockUserId);
    });

    it('should leave _id undefined when not provided', () => {
      // Arrange
      const data = {
        userId: 'user-123',
        name: 'Jane Doe',
      };

      // Act
      const student = new Student(data);

      // Assert
      expect(student._id).toBeUndefined();
    });

    it('should set ownerAlertPrefs when provided', () => {
      const data = {
        userId: 'user-123',
        name: 'Jane Doe',
        ownerAlertPrefs: { receiveAlerts: true, alertChannels: ['email', 'sms'] as const },
      };
      const student = new Student(data);
      expect(student.ownerAlertPrefs).toEqual({
        receiveAlerts: true,
        alertChannels: ['email', 'sms'],
      });
    });
  });

  describe('hasContact', () => {
    it('should return true when a contact with the email exists', () => {
      const student = new Student({
        userId: 'user-123',
        name: 'Jane Doe',
        sharedWith: [
          { email: 'other@example.com', role: 'parent', status: 'accepted', invitedAt: new Date() },
        ],
      });
      expect(student.hasContact('other@example.com')).toBe(true);
    });

    it('should be case-insensitive', () => {
      const student = new Student({
        userId: 'user-123',
        name: 'Jane Doe',
        sharedWith: [
          { email: 'Other@Example.com', role: 'parent', status: 'pending', invitedAt: new Date() },
        ],
      });
      expect(student.hasContact('other@example.com')).toBe(true);
      expect(student.hasContact('OTHER@EXAMPLE.COM')).toBe(true);
    });

    it('should return false when no contact has the email', () => {
      const student = new Student({
        userId: 'user-123',
        name: 'Jane Doe',
        sharedWith: [
          { email: 'a@example.com', role: 'parent', status: 'accepted', invitedAt: new Date() },
        ],
      });
      expect(student.hasContact('b@example.com')).toBe(false);
    });

    it('should return false when sharedWith is empty', () => {
      const student = new Student({ userId: 'user-123', name: 'Jane Doe' });
      expect(student.hasContact('any@example.com')).toBe(false);
    });
  });

  describe('getAllAlertRecipients', () => {
    it("carries each person's delivery choice for this student, and none when they never chose", () => {
      const student = new Student({
        userId: 'user-123',
        name: 'Jane Doe',
        ownerAlertPrefs: { receiveAlerts: true, alertChannels: ['email'], delivery: 'digest' },
        sharedWith: [
          {
            email: 'now@example.com',
            role: 'parent',
            status: 'accepted',
            invitedAt: new Date(),
            userId: 'adult-1',
            delivery: 'now',
          },
          {
            email: 'unset@example.com',
            role: 'parent',
            status: 'accepted',
            invitedAt: new Date(),
            userId: 'adult-2',
          },
        ],
      });

      const out = student.getAllAlertRecipients('owner@example.com');

      expect(out.map((r) => [r.email, r.delivery])).toEqual([
        ['owner@example.com', 'digest'],
        ['now@example.com', 'now'],
        ['unset@example.com', undefined],
      ]);
      expect(out[2]).not.toHaveProperty('delivery');
      expect(student.alertPrefsFor('adult-1')?.delivery).toBe('now');
    });

    it('should return owner when ownerAlertPrefs is absent (default opted in)', () => {
      const student = new Student({
        userId: 'user-123',
        name: 'Jane Doe',
        sharedWith: [],
      });
      const out = student.getAllAlertRecipients('owner@example.com', '+15551234567');
      expect(out).toHaveLength(1);
      expect(out[0]).toMatchObject({
        email: 'owner@example.com',
        phone: '+15551234567',
        channels: ['email'],
        isPrimary: true,
      });
    });

    it('should exclude owner when ownerAlertPrefs.receiveAlerts is false', () => {
      const student = new Student({
        userId: 'user-123',
        name: 'Jane Doe',
        sharedWith: [],
        ownerAlertPrefs: { receiveAlerts: false, alertChannels: ['email'] },
      });
      const out = student.getAllAlertRecipients('owner@example.com');
      expect(out).toHaveLength(0);
    });

    it('should include accepted contacts with receiveAlerts not false', () => {
      const student = new Student({
        userId: 'user-123',
        name: 'Jane Doe',
        sharedWith: [
          {
            email: 'contact@example.com',
            name: 'Contact',
            role: 'parent',
            status: 'accepted',
            invitedAt: new Date(),
            acceptedAt: new Date(),
            receiveAlerts: true,
            alertChannels: ['email', 'sms'],
            phone: '+15559876543',
          },
        ],
      });
      const out = student.getAllAlertRecipients('owner@example.com');
      expect(out).toHaveLength(2);
      expect(out[0]).toMatchObject({ email: 'owner@example.com', isPrimary: true });
      expect(out[1]).toMatchObject({
        email: 'contact@example.com',
        phone: '+15559876543',
        name: 'Contact',
        channels: ['email', 'sms'],
        isPrimary: false,
      });
    });

    it('should exclude pending and declined contacts', () => {
      const student = new Student({
        userId: 'user-123',
        name: 'Jane Doe',
        sharedWith: [
          {
            email: 'pending@example.com',
            role: 'parent',
            status: 'pending',
            invitedAt: new Date(),
          },
          {
            email: 'declined@example.com',
            role: 'parent',
            status: 'declined',
            invitedAt: new Date(),
          },
        ],
      });
      const out = student.getAllAlertRecipients('owner@example.com');
      expect(out).toHaveLength(1);
      expect(out[0]!.email).toBe('owner@example.com');
    });

    it('should exclude accepted contact with receiveAlerts false', () => {
      const student = new Student({
        userId: 'user-123',
        name: 'Jane Doe',
        sharedWith: [
          {
            email: 'optedout@example.com',
            role: 'parent',
            status: 'accepted',
            invitedAt: new Date(),
            acceptedAt: new Date(),
            receiveAlerts: false,
          },
        ],
      });
      const out = student.getAllAlertRecipients('owner@example.com');
      expect(out).toHaveLength(1);
      expect(out[0]!.email).toBe('owner@example.com');
    });

    it('should use ownerAlertPrefs.alertChannels for owner', () => {
      const student = new Student({
        userId: 'user-123',
        name: 'Jane Doe',
        sharedWith: [],
        ownerAlertPrefs: { receiveAlerts: true, alertChannels: ['email', 'sms'] },
      });
      const out = student.getAllAlertRecipients('owner@example.com', '+15550001111');
      expect(out[0]!.channels).toEqual(['email', 'sms']);
    });

    it('should include student alertEmail as recipient when set', () => {
      const student = new Student({
        userId: 'user-123',
        name: 'Avery',
        sharedWith: [],
        ownerAlertPrefs: { receiveAlerts: true, alertChannels: ['email'] },
        alertEmail: 'student.one@exampleisd.net',
      });
      const out = student.getAllAlertRecipients('owner@example.com');
      expect(out).toHaveLength(2);
      expect(out[0]!.email).toBe('owner@example.com');
      expect(out[0]!.isPrimary).toBe(true);
      expect(out[1]!.email).toBe('student.one@exampleisd.net');
      expect(out[1]!.channels).toEqual(['email']);
      expect(out[1]!.isPrimary).toBe(false);
    });

    it('should not add student recipient when alertEmail is empty or whitespace', () => {
      const student = new Student({
        userId: 'user-123',
        name: 'Avery',
        sharedWith: [],
        alertEmail: '   ',
      });
      const out = student.getAllAlertRecipients('owner@example.com');
      expect(out).toHaveLength(1);
    });
  });

  describe('sharing access (sharing-spec §4.1)', () => {
    const student = new Student({
      userId: 'owner-1',
      name: 'Ava',
      sharedWith: [
        {
          userId: 'admin-1',
          email: 'jessica@example.com',
          role: 'parent',
          status: 'accepted',
          isAdmin: true,
          invitedAt: new Date(),
        },
        {
          userId: 'member-1',
          email: 'robert@example.com',
          role: 'guardian',
          status: 'accepted',
          invitedAt: new Date(),
        },
        {
          email: 'pending@example.com',
          role: 'caregiver',
          status: 'pending',
          invitedAt: new Date(),
        },
        {
          email: 'declined@example.com',
          role: 'parent',
          status: 'declined',
          invitedAt: new Date(),
        },
      ],
    });

    it('accessFor reports owner, admin, member, or null', () => {
      expect(student.accessFor('owner-1')).toBe('owner');
      expect(student.accessFor('admin-1')).toBe('admin');
      expect(student.accessFor('member-1')).toBe('member');
      expect(student.accessFor('stranger')).toBeNull();
    });

    it('peopleCount is the owner plus accepted adults only', () => {
      expect(student.peopleCount()).toBe(3);
      expect(new Student({ userId: 'solo', name: 'Solo' }).peopleCount()).toBe(1);
    });

    it("getAllAlertRecipients keeps the push channel and carries each adult's userId (S3)", () => {
      const withPush = new Student({
        userId: 'owner-1',
        name: 'Ava',
        ownerAlertPrefs: { receiveAlerts: true, alertChannels: ['email', 'push'] },
        sharedWith: [
          {
            userId: 'u',
            email: 'push@example.com',
            role: 'parent',
            status: 'accepted',
            invitedAt: new Date(),
            alertChannels: ['email', 'push'],
          },
        ],
      });
      const out = withPush.getAllAlertRecipients('owner@example.com');
      expect(out.find((r) => r.isPrimary)).toMatchObject({
        userId: 'owner-1',
        channels: ['email', 'push'],
      });
      expect(out.find((r) => !r.isPrimary)).toMatchObject({
        userId: 'u',
        channels: ['email', 'push'],
      });
    });
  });

  describe('alertPrefsFor (sharing-spec §4.5)', () => {
    const student = new Student({
      userId: 'owner-1',
      name: 'Ava',
      ownerAlertPrefs: { receiveAlerts: true, alertChannels: ['sms'], alertTypes: ['grade_drop'] },
      sharedWith: [
        {
          userId: 'admin-1',
          email: 'admin@example.com',
          role: 'guardian',
          status: 'accepted',
          invitedAt: new Date(),
          receiveAlerts: false,
          alertChannels: ['email', 'push'],
        },
        {
          userId: 'member-1',
          email: 'member@example.com',
          role: 'parent',
          status: 'accepted',
          invitedAt: new Date(),
        },
        {
          email: 'pending@example.com',
          role: 'parent',
          status: 'pending',
          invitedAt: new Date(),
        },
      ],
    });

    it('returns the owner prefs for the owner', () => {
      expect(student.alertPrefsFor('owner-1')).toEqual({
        receiveAlerts: true,
        alertChannels: ['sms'],
        alertTypes: ['grade_drop'],
        weeklyReviewCopy: false,
      });
    });

    it('returns the accepted row prefs, defaulting channels to email + push', () => {
      expect(student.alertPrefsFor('admin-1')).toMatchObject({
        receiveAlerts: false,
        alertChannels: ['email', 'push'],
      });
      expect(student.alertPrefsFor('member-1')).toMatchObject({
        receiveAlerts: true,
        alertChannels: ['email', 'push'],
      });
    });

    it('returns null for pending invitees and strangers', () => {
      expect(student.alertPrefsFor('stranger')).toBeNull();
      expect(new Student({ userId: 'o', name: 'X' }).alertPrefsFor('nobody')).toBeNull();
    });
  });

  describe('effective alert prefs (one default for storage, delivery and display)', () => {
    it('owner defaults to email only unless set', () => {
      expect(effectiveOwnerAlertPrefs(undefined)).toEqual({
        receiveAlerts: true,
        alertChannels: DEFAULT_OWNER_ALERT_CHANNELS,
        weeklyReviewCopy: false,
      });
      expect(
        effectiveOwnerAlertPrefs({
          receiveAlerts: false,
          alertChannels: ['sms', 'push'],
          alertTypes: ['test'],
        })
      ).toEqual({
        receiveAlerts: false,
        alertChannels: ['sms', 'push'],
        alertTypes: ['test'],
        weeklyReviewCopy: false,
      });
    });

    describe("the owner's texts follow the owner's own account", () => {
      const saved = (
        alertChannels: readonly SharedAlertChannel[],
        textsOff?: boolean
      ): IOwnerAlertPrefs => ({
        receiveAlerts: true,
        alertChannels,
        ...(textsOff !== undefined ? { textsOff } : {}),
      });
      const channels = (
        prefs: IOwnerAlertPrefs | undefined,
        texts: boolean
      ): readonly SharedAlertChannel[] => effectiveOwnerAlertPrefs(prefs, { texts }).alertChannels;

      it('an owner who saved nothing for the student gets texts when their account has texts on', () => {
        expect(effectiveOwnerAlertPrefs(undefined, { texts: true })).toEqual({
          receiveAlerts: true,
          alertChannels: ['email', 'sms'],
          weeklyReviewCopy: false,
        });
        expect(channels(undefined, false)).toEqual(['email']);
        expect(DEFAULT_OWNER_ALERT_CHANNELS).toEqual(['email']);
      });

      it('channels saved without text do not turn texts off: they were saved before texts were on', () => {
        expect(channels(saved(['email']), true)).toEqual(['email', 'sms']);
        expect(channels(saved(['email', 'push']), true)).toEqual(['email', 'push', 'sms']);
        expect(channels(saved(['push'], false), true)).toEqual(['push', 'sms']);
      });

      it('keeps the order of channels saved with text', () => {
        expect(channels(saved(['sms', 'push']), true)).toEqual(['sms', 'push']);
        expect(channels(saved(['sms']), true)).toEqual(['sms']);
      });

      it('an owner who turned texts off for the student gets none, whatever was saved', () => {
        expect(channels(saved(['email'], true), true)).toEqual(['email']);
        expect(channels(saved(['email', 'sms'], true), true)).toEqual(['email']);
      });

      it('with texts off for the account no student has text, whatever was saved', () => {
        expect(channels(saved(['email', 'sms']), false)).toEqual(['email']);
        expect(channels(saved(['sms', 'push'], false), false)).toEqual(['push']);
        expect(channels(saved(['sms']), false)).toEqual([]);
      });

      it('an owner who turned every channel off stays silenced when their account has texts on', () => {
        expect(channels(saved([]), true)).toEqual([]);
      });

      it('says nothing about texts to a caller that does not know the account: the channels as saved', () => {
        expect(effectiveOwnerAlertPrefs(saved(['email'])).alertChannels).toEqual(['email']);
        expect(effectiveOwnerAlertPrefs(saved(['sms', 'push'], true)).alertChannels).toEqual([
          'sms',
          'push',
        ]);
      });

      it('does not hand on what was said about texts: it is in the channels', () => {
        expect(effectiveOwnerAlertPrefs(saved(['email'], true), { texts: true })).toEqual({
          receiveAlerts: true,
          alertChannels: ['email'],
          weeklyReviewCopy: false,
        });
      });
    });

    describe('ownerTextsOffAfterSave', () => {
      const before = (textsOff?: boolean): IOwnerAlertPrefs => ({
        receiveAlerts: true,
        alertChannels: ['email'],
        ...(textsOff !== undefined ? { textsOff } : {}),
      });

      it('leaving text out turns texts off for the student while the account has texts on', () => {
        expect(ownerTextsOffAfterSave(undefined, ['email'], { texts: true })).toBe(true);
        expect(ownerTextsOffAfterSave(before(false), ['email', 'push'], { texts: true })).toBe(
          true
        );
      });

      it('turning every channel off says nothing about text: what was said before stands', () => {
        expect(ownerTextsOffAfterSave(undefined, [], { texts: true })).toBe(false);
        expect(ownerTextsOffAfterSave(before(), [], { texts: true })).toBe(false);
        expect(ownerTextsOffAfterSave(before(true), [], { texts: true })).toBe(true);
        expect(ownerTextsOffAfterSave(before(true), [], { texts: false })).toBe(true);
      });

      it('coming back from every channel off, text left out is not a refusal: it was not shown as on', () => {
        const silenced = (textsOff?: boolean): IOwnerAlertPrefs => ({
          receiveAlerts: false,
          alertChannels: [],
          ...(textsOff !== undefined ? { textsOff } : {}),
        });

        // "Turn alerts back on" in the phone app sends email and push in one tap.
        expect(ownerTextsOffAfterSave(silenced(), ['email', 'push'], { texts: true })).toBe(false);
        expect(ownerTextsOffAfterSave(silenced(), ['email'], { texts: false })).toBe(false);
        // An owner who had turned texts off for the student before silencing still has them off.
        expect(ownerTextsOffAfterSave(silenced(true), ['email', 'push'], { texts: true })).toBe(
          true
        );
      });

      it('text left out again by an owner who had turned it off keeps it off', () => {
        expect(ownerTextsOffAfterSave(before(true), ['email', 'push'], { texts: true })).toBe(true);
      });

      it('leaving text out says nothing while the account has texts off: text was not on offer', () => {
        expect(ownerTextsOffAfterSave(undefined, ['email'], { texts: false })).toBe(false);
        expect(ownerTextsOffAfterSave(before(), ['email', 'push'], { texts: false })).toBe(false);
        expect(ownerTextsOffAfterSave(before(false), [], { texts: false })).toBe(false);
        // What they said earlier, while texts were on, stands.
        expect(ownerTextsOffAfterSave(before(true), ['email'], { texts: false })).toBe(true);
      });

      it('choosing text turns texts back on for the student, whatever the account says', () => {
        expect(ownerTextsOffAfterSave(before(true), ['email', 'sms'], { texts: true })).toBe(false);
        expect(ownerTextsOffAfterSave(before(true), ['sms'], { texts: false })).toBe(false);
      });

      it('a save that says nothing about channels keeps what was said about texts', () => {
        expect(ownerTextsOffAfterSave(before(true), undefined, { texts: true })).toBe(true);
        expect(ownerTextsOffAfterSave(before(false), undefined, { texts: true })).toBe(false);
        expect(ownerTextsOffAfterSave(before(), undefined, { texts: true })).toBe(false);
        expect(ownerTextsOffAfterSave(undefined, undefined, { texts: true })).toBe(false);
      });
    });

    it('a shared adult with no stored channels reads as email + push (spec §8 Q4)', () => {
      expect(effectiveSharedAlertPrefs({})).toEqual({
        receiveAlerts: true,
        alertChannels: DEFAULT_SHARED_ALERT_CHANNELS,
        weeklyReviewCopy: false,
      });
      expect(DEFAULT_SHARED_ALERT_CHANNELS).toEqual(['email', 'push']);
      expect(
        effectiveSharedAlertPrefs({ receiveAlerts: false, alertChannels: [], alertTypes: ['x'] })
      ).toEqual({
        receiveAlerts: false,
        alertChannels: [],
        alertTypes: ['x'],
        weeklyReviewCopy: false,
      });
      // The weekly-review copy toggle rides along (student review §3.3 Q2).
      expect(effectiveSharedAlertPrefs({ weeklyReviewCopy: true }).weeklyReviewCopy).toBe(true);
      expect(
        effectiveOwnerAlertPrefs({
          receiveAlerts: true,
          alertChannels: ['email'],
          weeklyReviewCopy: true,
        }).weeklyReviewCopy
      ).toBe(true);
    });

    it('getAllAlertRecipients and alertPrefsFor read the same defaults', () => {
      const student = new Student({
        userId: 'owner-1',
        name: 'Ava',
        sharedWith: [
          {
            userId: 'm',
            email: 'm@example.com',
            role: 'parent',
            status: 'accepted',
            invitedAt: new Date(),
          },
        ],
      });
      const shared = student.getAllAlertRecipients('o@example.com').find((r) => !r.isPrimary);
      expect(shared?.channels).toEqual(['email', 'push']);
      expect(student.alertPrefsFor('m')?.alertChannels).toEqual(['email', 'push']);
      expect(student.alertPrefsFor('owner-1')?.alertChannels).toEqual(['email']);
    });

    it('getAllAlertRecipients and alertPrefsFor read the owner default with the account of the owner', () => {
      const student = new Student({
        userId: 'owner-1',
        name: 'Ava',
        sharedWith: [
          {
            userId: 'm',
            email: 'm@example.com',
            phone: '+15125550111',
            role: 'parent',
            status: 'accepted',
            invitedAt: new Date(),
          },
        ],
      });

      const withTexts = student.getAllAlertRecipients('o@example.com', '+15125550100', {
        texts: true,
      });
      const withoutTexts = student.getAllAlertRecipients('o@example.com', undefined, {
        texts: false,
      });

      expect(withTexts[0]).toMatchObject({
        isPrimary: true,
        phone: '+15125550100',
        channels: ['email', 'sms'],
      });
      expect(withoutTexts[0]).toMatchObject({ isPrimary: true, channels: ['email'] });
      expect(student.alertPrefsFor('owner-1', { texts: true })?.alertChannels).toEqual([
        'email',
        'sms',
      ]);
      expect(student.alertPrefsFor('owner-1', { texts: false })?.alertChannels).toEqual(['email']);
      // Another adult has their own row: the account of the owner says nothing about them.
      expect(withTexts[1]).toMatchObject({ isPrimary: false, channels: ['email', 'push'] });
      // Their own account does, as the owner's does for the owner.
      expect(student.alertPrefsFor('m', { texts: true })?.alertChannels).toEqual([
        'email',
        'push',
        'sms',
      ]);
      expect(student.alertPrefsFor('m')?.alertChannels).toEqual(['email', 'push']);
    });

    it('leaves out an owner who turned alerts off for the student, texts or not', () => {
      const student = new Student({
        userId: 'owner-1',
        name: 'Ava',
        ownerAlertPrefs: { receiveAlerts: false, alertChannels: ['email', 'sms'] },
      });

      expect(
        student.getAllAlertRecipients('o@example.com', '+15125550100', { texts: true })
      ).toEqual([]);
    });
  });

  // A shared adult's texts follow their own account, the same rule as the owner's.
  describe("an adult the student is shared with: texts follow the adult's own account", () => {
    const ACCOUNT_PHONE = '+15125550160';
    const ROW_PHONE = '+15125550161';
    const TEXTS_ON: IAccountTexts = { texts: true, phone: ACCOUNT_PHONE };
    /** A number on the account, but texts not on (no opt-in, or the SMS switch off). */
    const NUMBER_TEXTS_OFF: IAccountTexts = { texts: false, phone: ACCOUNT_PHONE };
    const NO_NUMBER: IAccountTexts = { texts: false };

    const row = (fields: Partial<ISharedParent> = {}): ISharedParent => ({
      userId: 'adult-1',
      email: 'adult@example.com',
      role: 'parent',
      status: 'accepted',
      invitedAt: new Date('2026-11-01T00:00:00Z'),
      acceptedAt: new Date('2026-11-02T00:00:00Z'),
      // What accepting an invitation writes when the inviter chose nothing.
      alertChannels: ['email', 'push'],
      ...fields,
    });
    const channels = (r: ISharedParent, account?: IAccountTexts): readonly SharedAlertChannel[] =>
      effectiveSharedAlertPrefs(r, account).alertChannels;

    describe('effectiveSharedAlertPrefs', () => {
      it('with texts on for the account, text is on for the student: the old email + push default is not a refusal', () => {
        expect(channels(row(), TEXTS_ON)).toEqual(['email', 'push', 'sms']);
        expect(channels(row({ alertChannels: undefined }), TEXTS_ON)).toEqual([
          'email',
          'push',
          'sms',
        ]);
        expect(channels(row({ alertChannels: ['sms', 'email'] }), TEXTS_ON)).toEqual([
          'sms',
          'email',
        ]);
      });

      it('an adult who turned texts off for the student gets none there, whatever was saved', () => {
        expect(channels(row({ textsOff: true }), TEXTS_ON)).toEqual(['email', 'push']);
        expect(
          channels(row({ textsOff: true, alertChannels: ['email', 'sms'] }), TEXTS_ON)
        ).toEqual(['email']);
      });

      it('an adult who silenced the student stays silenced', () => {
        expect(channels(row({ receiveAlerts: false, alertChannels: [] }), TEXTS_ON)).toEqual([]);
      });

      it('with a number on the account and texts off there, no student has text', () => {
        expect(channels(row({ alertChannels: ['email', 'sms'] }), NUMBER_TEXTS_OFF)).toEqual([
          'email',
        ]);
      });

      it('with no number on the account, the row decides (an opt-in from the inviter link)', () => {
        expect(channels(row({ alertChannels: ['email', 'sms'] }), NO_NUMBER)).toEqual([
          'email',
          'sms',
        ]);
        expect(channels(row(), NO_NUMBER)).toEqual(['email', 'push']);
      });

      it('says nothing new to a caller that does not know the account: the channels on the row', () => {
        expect(channels(row())).toEqual(['email', 'push']);
        expect(channels(row({ alertChannels: ['email', 'sms'], textsOff: true }))).toEqual([
          'email',
          'sms',
        ]);
      });
    });

    describe('sharedTextNumber', () => {
      it('is the account number when the account has texts on, whatever the row holds', () => {
        expect(sharedTextNumber(row({ phone: ROW_PHONE }), TEXTS_ON)).toBe(ACCOUNT_PHONE);
        expect(sharedTextNumber(row(), TEXTS_ON)).toBe(ACCOUNT_PHONE);
      });

      it('is none when the account has a number with texts off, even with a number on the row', () => {
        expect(sharedTextNumber(row({ phone: ROW_PHONE }), NUMBER_TEXTS_OFF)).toBeUndefined();
      });

      it('is the row number when the account has none, and when the account is not known', () => {
        expect(sharedTextNumber(row({ phone: ROW_PHONE }), NO_NUMBER)).toBe(ROW_PHONE);
        expect(sharedTextNumber(row({ phone: ROW_PHONE }), undefined)).toBe(ROW_PHONE);
        expect(sharedTextNumber(row(), NO_NUMBER)).toBeUndefined();
      });
    });

    describe("sharedTextsOffAfterSave: the owner's rule, against the adult's account", () => {
      it('leaving text out while it was on turns texts off for this student', () => {
        expect(sharedTextsOffAfterSave(row(), ['email', 'push'], TEXTS_ON)).toBe(true);
      });

      it('choosing text turns it back on; silence and a save without channels keep what was said', () => {
        expect(sharedTextsOffAfterSave(row({ textsOff: true }), ['email', 'sms'], TEXTS_ON)).toBe(
          false
        );
        expect(sharedTextsOffAfterSave(row({ textsOff: true }), [], TEXTS_ON)).toBe(true);
        expect(sharedTextsOffAfterSave(row(), [], TEXTS_ON)).toBe(false);
        expect(sharedTextsOffAfterSave(row({ textsOff: true }), undefined, TEXTS_ON)).toBe(true);
      });

      it('says nothing while the account has texts off: text was not on offer', () => {
        expect(sharedTextsOffAfterSave(row(), ['email'], NUMBER_TEXTS_OFF)).toBe(false);
      });

      it('coming back from silence with email and push is not a refusal', () => {
        expect(
          sharedTextsOffAfterSave(
            row({ receiveAlerts: false, alertChannels: [] }),
            ['email', 'push'],
            TEXTS_ON
          )
        ).toBe(false);
      });
    });

    describe('getAllAlertRecipients and alertPrefsFor', () => {
      const student = (rows: readonly ISharedParent[]): Student =>
        new Student({ userId: 'owner-1', name: 'Sam Example', sharedWith: rows });

      it('texts an adult with texts on at their account number, for every student but one they turned off', () => {
        const accounts = new Map([['adult-1', TEXTS_ON]]);
        const on = student([row({ phone: ROW_PHONE })]).getAllAlertRecipients(
          'owner@example.com',
          undefined,
          { texts: false },
          accounts
        );
        expect(on[1]).toMatchObject({
          email: 'adult@example.com',
          phone: ACCOUNT_PHONE,
          userId: 'adult-1',
          channels: ['email', 'push', 'sms'],
        });

        const off = student([row({ textsOff: true })]).getAllAlertRecipients(
          'owner@example.com',
          undefined,
          { texts: false },
          accounts
        );
        expect(off[1]?.channels).toEqual(['email', 'push']);
      });

      it('gives no text to an adult whose account has texts off, even with an old row number', () => {
        const out = student([
          row({ phone: ROW_PHONE, alertChannels: ['email', 'sms'] }),
        ]).getAllAlertRecipients(
          'owner@example.com',
          undefined,
          { texts: false },
          new Map([['adult-1', NUMBER_TEXTS_OFF]])
        );
        expect(out[1]?.channels).toEqual(['email']);
        expect(out[1]?.phone).toBeUndefined();
      });

      it('reads an adult missing from the accounts from their row alone, as before', () => {
        const out = student([
          row({ phone: ROW_PHONE, alertChannels: ['email', 'sms'] }),
        ]).getAllAlertRecipients('owner@example.com', undefined, { texts: false }, new Map());
        expect(out[1]).toMatchObject({ phone: ROW_PHONE, channels: ['email', 'sms'] });
      });

      it('shows the adult their own channels as delivery reads them', () => {
        const s = student([row()]);
        expect(s.alertPrefsFor('adult-1', TEXTS_ON)?.alertChannels).toEqual([
          'email',
          'push',
          'sms',
        ]);
        expect(s.alertPrefsFor('adult-1', NUMBER_TEXTS_OFF)?.alertChannels).toEqual([
          'email',
          'push',
        ]);
      });

      it("leaves the owner's texts as they were", () => {
        const s = student([row()]);
        const out = s.getAllAlertRecipients(
          'owner@example.com',
          '+15125550100',
          { texts: true },
          new Map([['adult-1', NO_NUMBER]])
        );
        expect(out[0]).toMatchObject({
          email: 'owner@example.com',
          phone: '+15125550100',
          channels: ['email', 'sms'],
          isPrimary: true,
        });
        expect(s.alertPrefsFor('owner-1', { texts: false })?.alertChannels).toEqual(['email']);
      });
    });
  });
});
