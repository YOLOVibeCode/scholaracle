/**
 * Tests for DigestSender implementation (TDD — M1).
 * RED phase: tests first, implementation follows.
 */

import type { Db } from 'mongodb';
import type { IEmailDigestPendingItem } from '@scholaracle/database';
import { DigestSender } from './digest-sender';
import type { IDigestInsightService, IDigestServerAiConsent } from './interfaces';
import type { IEmailTransport } from '@scholaracle/agents';

function makeItem(overrides: Partial<IEmailDigestPendingItem>): IEmailDigestPendingItem {
  return {
    _id: overrides._id ?? `id-${Math.random().toString(16).slice(2)}`,
    userId: 'user-123',
    recipientEmail: 'parent@test.com',
    alertType: 'missing_assignment',
    severity: 'high',
    subject: 'Alert',
    body: 'Alert message',
    studentName: 'Avery',
    createdAt: new Date(),
    ...overrides,
  };
}

/** Server AI consent that answers the same for every email, and records what it was asked. */
function consentIs(isAllowed: boolean): IDigestServerAiConsent & { allows: jest.Mock } {
  return { allows: jest.fn().mockResolvedValue(isAllowed) };
}

describe('DigestSender', () => {
  let mockDb: Db;
  let mockTransport: IEmailTransport;
  let mockDigestRepo: {
    findByUserId: jest.Mock;
    deleteByIds: jest.Mock;
  };
  let mockCommLogRepo: {
    create: jest.Mock;
  };

  beforeEach(() => {
    mockDigestRepo = {
      findByUserId: jest.fn(),
      deleteByIds: jest.fn(),
    };
    mockCommLogRepo = {
      create: jest.fn(),
    };
    mockDb = {} as Db;
    mockTransport = {
      send: jest.fn().mockResolvedValue(undefined),
    };
  });

  it('should do nothing when no pending items exist for user', async () => {
    mockDigestRepo.findByUserId.mockResolvedValue([]);

    const sender = new DigestSender(
      mockDb,
      mockTransport,
      'from@test.com',
      'Test',
      'https://example.com',
      mockDigestRepo as never,
      mockCommLogRepo as never
    );

    await sender.sendDigestForUser('user-123');

    expect(mockTransport.send).not.toHaveBeenCalled();
    expect(mockDigestRepo.deleteByIds).not.toHaveBeenCalled();
  });

  it('should send one email per recipient with grouped items', async () => {
    const items: IEmailDigestPendingItem[] = [
      makeItem({
        recipientEmail: 'parent1@test.com',
        alertType: 'missing_assignment',
        severity: 'high',
        subject: 'Missing Assignment',
        body: 'Math homework due today',
      }),
      makeItem({
        recipientEmail: 'parent1@test.com',
        alertType: 'grade_drop',
        severity: 'medium',
        subject: 'Grade Drop',
        body: 'Science grade dropped from A to B',
      }),
      makeItem({
        recipientEmail: 'parent2@test.com',
        alertType: 'missing_assignment',
        severity: 'high',
        subject: 'Missing Assignment',
        body: 'Math homework due today',
      }),
    ];
    mockDigestRepo.findByUserId.mockResolvedValue(items);
    mockDigestRepo.deleteByIds.mockResolvedValue(undefined);
    mockCommLogRepo.create.mockResolvedValue(undefined);

    const sender = new DigestSender(
      mockDb,
      mockTransport,
      'from@test.com',
      'Test',
      'https://example.com',
      mockDigestRepo as never,
      mockCommLogRepo as never
    );

    await sender.sendDigestForUser('user-123');

    expect(mockTransport.send).toHaveBeenCalledTimes(2);
    expect(mockTransport.send).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'parent1@test.com',
        from: { email: 'from@test.com', name: 'Test' },
      })
    );
    expect(mockTransport.send).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'parent2@test.com',
      })
    );
    expect(mockDigestRepo.deleteByIds).toHaveBeenCalledWith(
      expect.arrayContaining(items.map((i) => i._id as string))
    );
    expect(mockCommLogRepo.create).toHaveBeenCalledTimes(2);
  });

  it('should filter items when itemFilter is provided', async () => {
    const items: IEmailDigestPendingItem[] = [
      makeItem({
        alertType: 'urgent',
        severity: 'critical',
        subject: 'Urgent',
        body: 'Critical issue requires attention',
      }),
      makeItem({
        alertType: 'info',
        severity: 'low',
        subject: 'Info',
        body: 'Low priority informational item',
      }),
    ];
    mockDigestRepo.findByUserId.mockResolvedValue(items);
    mockDigestRepo.deleteByIds.mockResolvedValue(undefined);
    mockCommLogRepo.create.mockResolvedValue(undefined);

    const sender = new DigestSender(
      mockDb,
      mockTransport,
      'from@test.com',
      'Test',
      'https://example.com',
      mockDigestRepo as never,
      mockCommLogRepo as never
    );

    const criticalOnly = (item: IEmailDigestPendingItem): boolean => item.severity === 'critical';
    await sender.sendDigestForUser('user-123', criticalOnly);

    expect(mockTransport.send).toHaveBeenCalledTimes(1);
    const call = (mockTransport.send as jest.Mock).mock.calls[0][0] as { html: string };
    expect(call.html).toContain('Urgent');
    expect(call.html).not.toContain('Info');
  });

  it('should include AI insight when insight service is provided', async () => {
    const items: IEmailDigestPendingItem[] = [
      makeItem({
        alertType: 'missing_assignment',
        severity: 'high',
        subject: 'Missing Assignment',
        body: 'Math homework assignment is missing',
      }),
    ];
    mockDigestRepo.findByUserId.mockResolvedValue(items);
    mockDigestRepo.deleteByIds.mockResolvedValue(undefined);
    mockCommLogRepo.create.mockResolvedValue(undefined);

    const mockInsightService: IDigestInsightService = {
      generateInsight: jest.fn().mockResolvedValue('AI says: Focus on Math this week.'),
    };

    const sender = new DigestSender(
      mockDb,
      mockTransport,
      'from@test.com',
      'Test',
      'https://example.com',
      mockDigestRepo as never,
      mockCommLogRepo as never,
      mockInsightService,
      consentIs(true)
    );

    await sender.sendDigestForUser('user-123');

    expect(mockInsightService.generateInsight).toHaveBeenCalledWith(items, 'Avery');
    expect(mockTransport.send).toHaveBeenCalled();
    const call = (mockTransport.send as jest.Mock).mock.calls[0][0] as { html: string };
    expect(call.html).toContain('AI says: Focus on Math this week.');
  });

  it('should log comm record on send success', async () => {
    const items: IEmailDigestPendingItem[] = [
      makeItem({
        alertType: 'alert',
        severity: 'high',
        subject: 'Alert',
        body: 'Important alert message',
      }),
    ];
    mockDigestRepo.findByUserId.mockResolvedValue(items);
    mockDigestRepo.deleteByIds.mockResolvedValue(undefined);
    mockCommLogRepo.create.mockResolvedValue(undefined);

    const sender = new DigestSender(
      mockDb,
      mockTransport,
      'from@test.com',
      'Test',
      'https://example.com',
      mockDigestRepo as never,
      mockCommLogRepo as never
    );

    await sender.sendDigestForUser('user-123');

    expect(mockCommLogRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'user-123',
        // The digest is for this person: it is in their "Messages to you".
        recipientUserId: 'user-123',
        kind: 'digest',
        channel: 'email',
        status: 'sent',
        recipientEmail: 'parent@test.com',
      })
    );
  });

  it('should log comm record on send failure and not throw', async () => {
    const items: IEmailDigestPendingItem[] = [
      makeItem({
        alertType: 'alert',
        severity: 'high',
        subject: 'Alert',
        body: 'Important alert message',
      }),
    ];
    mockDigestRepo.findByUserId.mockResolvedValue(items);
    mockDigestRepo.deleteByIds.mockResolvedValue(undefined);
    mockCommLogRepo.create.mockResolvedValue(undefined);
    mockTransport.send = jest.fn().mockRejectedValue(new Error('SendGrid error'));

    const sender = new DigestSender(
      mockDb,
      mockTransport,
      'from@test.com',
      'Test',
      'https://example.com',
      mockDigestRepo as never,
      mockCommLogRepo as never
    );

    await sender.sendDigestForUser('user-123');

    expect(mockCommLogRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'user-123',
        channel: 'email',
        status: 'failed',
        failureReason: 'SendGrid error',
      })
    );
    expect(mockDigestRepo.deleteByIds).not.toHaveBeenCalled();
  });

  it('sends one email per recipient per child and deletes only those items', async () => {
    const maya = makeItem({
      _id: 'maya-item',
      recipientEmail: 'parent@test.com',
      studentId: 'maya-id',
      studentName: 'Maya',
      subject: 'Maya missing',
      body: 'Maya essay is missing',
    });
    const leo = makeItem({
      _id: 'leo-item',
      recipientEmail: 'parent@test.com',
      studentId: 'leo-id',
      studentName: 'Leo',
      subject: 'Leo missing',
      body: 'Leo lab is missing',
    });
    mockDigestRepo.findByUserId.mockResolvedValue([maya, leo]);
    mockDigestRepo.deleteByIds.mockResolvedValue(undefined);
    mockCommLogRepo.create.mockResolvedValue(undefined);

    const sender = new DigestSender(
      mockDb,
      mockTransport,
      'from@test.com',
      'Test',
      'https://example.com',
      mockDigestRepo as never,
      mockCommLogRepo as never
    );

    await sender.sendDigestForUser('user-123');

    expect(mockTransport.send).toHaveBeenCalledTimes(2);
    const htmls = (mockTransport.send as jest.Mock).mock.calls.map(
      (call) => (call[0] as { html: string }).html
    );
    expect(htmls.some((html) => html.includes('Maya essay is missing'))).toBe(true);
    expect(htmls.some((html) => html.includes('Leo lab is missing'))).toBe(true);
    expect(htmls.find((html) => html.includes('Maya essay is missing'))).not.toContain(
      'Leo lab is missing'
    );
    expect(mockDigestRepo.deleteByIds).toHaveBeenCalledWith(['maya-item', 'leo-item']);
  });
  /**
   * The AI paragraph sends the child's alerts to the model. It is written only when the
   * account the email goes to and the child's account owner both have server AI on.
   */
  describe('the AI paragraph and server AI consent', () => {
    const PARAGRAPH = 'AI says: Focus on Math this week.';
    let insight: IDigestInsightService & { generateInsight: jest.Mock };

    function senderWith(consent?: IDigestServerAiConsent): DigestSender {
      return new DigestSender(
        mockDb,
        mockTransport,
        'from@test.com',
        'Test',
        'https://example.com',
        mockDigestRepo as never,
        mockCommLogRepo as never,
        insight,
        consent
      );
    }

    function sentHtml(): string[] {
      return (mockTransport.send as jest.Mock).mock.calls.map(
        (call) => (call[0] as { html: string }).html
      );
    }

    beforeEach(() => {
      insight = { generateInsight: jest.fn().mockResolvedValue(PARAGRAPH) };
      mockDigestRepo.deleteByIds.mockResolvedValue(undefined);
      mockCommLogRepo.create.mockResolvedValue(undefined);
    });

    it('asks about the address the email goes to and the child it is about', async () => {
      mockDigestRepo.findByUserId.mockResolvedValue([
        makeItem({ recipientEmail: 'coparent@test.com', studentId: 'child-1' }),
      ]);
      const consent = consentIs(true);

      await senderWith(consent).sendDigestForUser('owner-user');

      expect(consent.allows).toHaveBeenCalledWith({
        recipientEmail: 'coparent@test.com',
        studentId: 'child-1',
      });
      expect(insight.generateInsight).toHaveBeenCalledTimes(1);
      expect(sentHtml()[0]).toContain(PARAGRAPH);
    });

    it('makes no model call and leaves the paragraph out without consent', async () => {
      mockDigestRepo.findByUserId.mockResolvedValue([makeItem({ studentId: 'child-1' })]);

      await senderWith(consentIs(false)).sendDigestForUser('user-123');

      expect(insight.generateInsight).not.toHaveBeenCalled();
      expect(mockTransport.send).toHaveBeenCalledTimes(1);
      expect(sentHtml()[0]).not.toContain(PARAGRAPH);
    });

    it('makes no model call when it is given no consent check at all', async () => {
      mockDigestRepo.findByUserId.mockResolvedValue([makeItem({ studentId: 'child-1' })]);

      await senderWith(undefined).sendDigestForUser('user-123');

      expect(insight.generateInsight).not.toHaveBeenCalled();
      expect(sentHtml()[0]).not.toContain(PARAGRAPH);
    });

    it('still sends the email when the consent check fails', async () => {
      mockDigestRepo.findByUserId.mockResolvedValue([makeItem({ studentId: 'child-1' })]);
      const consent = { allows: jest.fn().mockRejectedValue(new Error('db down')) };

      await senderWith(consent).sendDigestForUser('user-123');

      expect(insight.generateInsight).not.toHaveBeenCalled();
      expect(mockTransport.send).toHaveBeenCalledTimes(1);
    });

    it('decides per email: one child allowed, the other not', async () => {
      mockDigestRepo.findByUserId.mockResolvedValue([
        makeItem({ _id: 'maya-item', studentId: 'maya-id', studentName: 'Maya', body: 'Maya' }),
        makeItem({ _id: 'leo-item', studentId: 'leo-id', studentName: 'Leo', body: 'Leo' }),
      ]);
      const consent = {
        allows: jest.fn(async ({ studentId }: { studentId?: string }) => studentId === 'maya-id'),
      };

      await senderWith(consent).sendDigestForUser('user-123');

      expect(insight.generateInsight).toHaveBeenCalledTimes(1);
      expect(insight.generateInsight).toHaveBeenCalledWith(
        [expect.objectContaining({ studentId: 'maya-id' })],
        'Maya'
      );
      const html = sentHtml();
      expect(html.find((h) => h.includes('Maya'))).toContain(PARAGRAPH);
      expect(html.find((h) => h.includes('Leo'))).not.toContain(PARAGRAPH);
    });

    it('makes no model call for a preview, even with consent', async () => {
      mockDigestRepo.findByUserId.mockResolvedValue([
        makeItem({ studentId: 'child-1', preview: true }),
      ]);
      const consent = consentIs(true);

      await senderWith(consent).sendDigestForUser('user-123');

      expect(insight.generateInsight).not.toHaveBeenCalled();
      expect(consent.allows).not.toHaveBeenCalled();
      expect(mockTransport.send).not.toHaveBeenCalled();
      expect(mockCommLogRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'preview' })
      );
      const row = mockCommLogRepo.create.mock.calls[0][0] as { htmlContent: string };
      expect(row.htmlContent).not.toContain(PARAGRAPH);
    });
  });
});
