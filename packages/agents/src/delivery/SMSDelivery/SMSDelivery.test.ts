import { SMSDelivery } from './SMSDelivery';
import {
  Notification,
  NotificationChannel,
  NotificationPriority,
  AgentType,
  DeliveryError,
} from '@scholaracle/contracts';
import { SmsNotSentError, type GuardedSmsSender } from '../../sms/GuardedSmsSender';

describe('SMSDelivery', () => {
  let smsDelivery: SMSDelivery;
  let mockGuarded: jest.Mocked<Pick<GuardedSmsSender, 'sendTransactional'>>;

  beforeEach(() => {
    mockGuarded = {
      sendTransactional: jest.fn().mockResolvedValue({ messageId: 'SM123' }),
    };
    smsDelivery = new SMSDelivery(mockGuarded as unknown as GuardedSmsSender);
  });

  it('supports SMS channel only', () => {
    expect(smsDelivery.supports(NotificationChannel.SMS)).toBe(true);
    expect(smsDelivery.supports(NotificationChannel.EMAIL)).toBe(false);
  });

  it('sends the concise one-segment SMS template for the alert, not the email body', async () => {
    const notification = new Notification({
      id: 'n1',
      agentType: AgentType.PARENT,
      studentId: 'stu-1',
      userId: '+15125550100',
      subject: 'Emma - Math Grade Drop: 85% \u2192 72%',
      body: 'GRADE DROP ALERT\n\nStudent: Emma\nCourse: Math ...',
      priority: NotificationPriority.CRITICAL,
      triggerType: 'grade_drop',
      triggerData: {
        studentName: 'Emma Johnson',
        course: 'Math',
        previousGrade: 85,
        currentGrade: 72,
      },
      channels: [NotificationChannel.SMS],
    });
    const result = await smsDelivery.deliver(notification);
    expect(result.success).toBe(true);
    expect(result.messageId).toBe('SM123');
    expect(mockGuarded.sendTransactional).toHaveBeenCalledWith(
      '+15125550100',
      "Scholarmancy: Emma's Math grade dropped from 85% to 72%. Details: https://scholarmancy.com/alerts Reply STOP to opt out.",
      expect.objectContaining({ templateName: 'sms_grade_drop' })
    );
  });

  it('links to the configured web origin', async () => {
    const delivery = new SMSDelivery(mockGuarded as unknown as GuardedSmsSender, {
      webOrigin: 'https://web-dev.example',
    });
    await delivery.deliver(
      new Notification({
        agentType: AgentType.PARENT,
        studentId: 'stu-1',
        userId: '+15125550100',
        subject: 's',
        body: 'b',
        priority: NotificationPriority.CRITICAL,
        triggerType: 'workload',
        triggerData: { studentName: 'Emma', assignmentCount: 3, isDueThisWeek: true },
        channels: [NotificationChannel.SMS],
      })
    );
    expect(mockGuarded.sendTransactional.mock.calls[0]![1]).toContain(
      'Details: https://web-dev.example/alerts'
    );
  });

  describe('whose text it is', () => {
    function textTo(recipientUserId?: string): Notification {
      return new Notification({
        agentType: AgentType.PARENT,
        studentId: 'stu-1',
        userId: '+15125550100',
        ...(recipientUserId !== undefined ? { recipientUserId } : {}),
        subject: 's',
        body: 'b',
        priority: NotificationPriority.HIGH,
        triggerType: 'workload',
        triggerData: { studentName: 'Emma', assignmentCount: 3, isDueThisWeek: true },
        channels: [NotificationChannel.SMS],
      });
    }

    it("goes to the phone number and is logged for the person's account", async () => {
      await smsDelivery.deliver(textTo('account-1'));

      const [to, , meta] = mockGuarded.sendTransactional.mock.calls[0]!;
      expect(to).toBe('+15125550100');
      expect(meta).toMatchObject({ userId: 'account-1' });
    });

    it('says who it went to, which child it is about and what it is, for the history', async () => {
      const child = '5f00000000000000000000c1';
      const result = await smsDelivery.deliver(
        new Notification({
          agentType: AgentType.PARENT,
          studentId: child,
          userId: '+15125550100',
          recipientUserId: 'account-1',
          subject: 's',
          body: 'b',
          priority: NotificationPriority.HIGH,
          triggerType: 'missing_assignment',
          triggerData: { studentName: 'Pip', missingCount: 3, missingItems: [] },
          channels: [NotificationChannel.SMS],
        })
      );

      const [, , meta] = mockGuarded.sendTransactional.mock.calls[0]!;
      expect(meta).toMatchObject({
        userId: 'account-1',
        recipientUserId: 'account-1',
        studentIds: [child],
        kind: 'missing_summary',
      });
      // The gate wrote the row; the worker must not write a second.
      expect(result.recorded).toBe(true);
    });

    it('names no account when the job did not say whose text it is', async () => {
      await smsDelivery.deliver(textTo());

      const [, , meta] = mockGuarded.sendTransactional.mock.calls[0]!;
      // The phone number is not an account: the sender falls back to it on its own.
      expect(meta?.userId).toBeUndefined();
    });
  });

  describe('new missing work', () => {
    const CHILD = '5f00000000000000000000c1';
    const missingWork = (recipientUserId?: string): Notification =>
      new Notification({
        agentType: AgentType.PARENT,
        studentId: CHILD,
        userId: '+15125550100',
        ...(recipientUserId !== undefined ? { recipientUserId } : {}),
        subject: 's',
        body: 'b',
        priority: NotificationPriority.HIGH,
        triggerType: 'missing_assignment',
        triggerData: { studentName: 'Pip Example', missingCount: 2, missingItems: [] },
        channels: [NotificationChannel.SMS],
      });
    const composed = {
      body: 'Scholarmancy: Pip 2 new missing (5 total). scholarmancy.com/s/Ab3xK9pQ2z Reply STOP to opt out.',
      logId: '65a000000000000000000009',
      summary: { generatedAt: '2026-12-04T22:00:00.000Z', children: [] },
    };

    it('goes as the summary text, its record under the id its link opens', async () => {
      const compose = jest.fn().mockResolvedValue(composed);
      const delivery = new SMSDelivery(mockGuarded as unknown as GuardedSmsSender, {
        missingSummary: { compose },
      });

      const result = await delivery.deliver(missingWork('5f00000000000000000000a1'));

      expect(compose).toHaveBeenCalledWith({
        recipientUserId: '5f00000000000000000000a1',
        studentId: CHILD,
        triggerData: expect.objectContaining({ missingCount: 2 }),
      });
      expect(mockGuarded.sendTransactional).toHaveBeenCalledTimes(1);
      expect(mockGuarded.sendTransactional).toHaveBeenCalledWith(
        '+15125550100',
        composed.body,
        expect.objectContaining({
          recipientUserId: '5f00000000000000000000a1',
          studentIds: [CHILD],
          kind: 'missing_summary',
          templateName: 'sms_missing_summary',
          logId: composed.logId,
          summary: composed.summary,
        })
      );
      expect(result).toMatchObject({ success: true, recorded: true });
    });

    it.each([
      ['cannot be built', jest.fn().mockResolvedValue(null)],
      ['fails to be built', jest.fn().mockRejectedValue(new Error('database down'))],
    ])('goes as the alert text when the summary %s', async (_what, compose) => {
      jest.spyOn(console, 'warn').mockImplementation(() => undefined);
      const delivery = new SMSDelivery(mockGuarded as unknown as GuardedSmsSender, {
        missingSummary: { compose },
      });

      await delivery.deliver(missingWork('5f00000000000000000000a1'));

      const [, body, meta] = mockGuarded.sendTransactional.mock.calls[0]!;
      expect(body).toBe(
        'Scholarmancy: Pip has 2 new missing assignments in a class. Details: https://scholarmancy.com/alerts Reply STOP to opt out.'
      );
      expect(meta).not.toHaveProperty('logId');
    });

    it('is not built for a text with no account to link to, nor for other alerts', async () => {
      const compose = jest.fn().mockResolvedValue(composed);
      const delivery = new SMSDelivery(mockGuarded as unknown as GuardedSmsSender, {
        missingSummary: { compose },
      });

      await delivery.deliver(missingWork());
      await delivery.deliver(
        new Notification({
          agentType: AgentType.PARENT,
          studentId: CHILD,
          userId: '+15125550100',
          recipientUserId: '5f00000000000000000000a1',
          subject: 's',
          body: 'b',
          priority: NotificationPriority.HIGH,
          triggerType: 'grade_drop',
          triggerData: { studentName: 'Pip', course: 'Math' },
          channels: [NotificationChannel.SMS],
        })
      );

      expect(compose).not.toHaveBeenCalled();
    });
  });

  describe('a text that is not sent', () => {
    const text = (): Notification =>
      new Notification({
        id: 'n1',
        agentType: AgentType.PARENT,
        studentId: 'stu-1',
        userId: '+15125550100',
        subject: 's',
        body: 'b',
        priority: NotificationPriority.HIGH,
        triggerType: 'workload',
        triggerData: { studentName: 'Emma', assignmentCount: 3, isDueThisWeek: true },
        channels: [NotificationChannel.SMS],
      });

    it.each([
      ['recipient', 'no_consent'],
      ['recipient', 'opted_out'],
      ['recipient', 'invalid_phone'],
      ['refused', 'relay_http_403'],
      ['rate_limited', 'rate_limited'],
    ] as const)(
      'is not delivered and is not tried again when trying again would end the same way (%s: %s)',
      async (kind, reason) => {
        mockGuarded.sendTransactional.mockRejectedValue(new SmsNotSentError(reason, kind));

        const result = await smsDelivery.deliver(text());

        expect(result).toEqual({
          success: false,
          channel: NotificationChannel.SMS,
          error: reason,
          // The gate kept its row as failed: nobody writes another.
          recorded: true,
        });
      }
    );

    it('is handed back to be tried again when the relay could not be reached', async () => {
      const unreachable = new SmsNotSentError('relay_unreachable', 'unavailable');
      mockGuarded.sendTransactional.mockRejectedValue(unreachable);

      await expect(smsDelivery.deliver(text())).rejects.toBe(unreachable);
    });

    it('is tried again after an error nobody expected, and the error names nobody', async () => {
      mockGuarded.sendTransactional.mockRejectedValue(
        new Error('cannot read properties of +15125550100')
      );

      const failure = await smsDelivery.deliver(text()).catch((error: unknown) => error);

      expect(failure).toBeInstanceOf(DeliveryError);
      expect((failure as DeliveryError).message).toBe('SMS not sent: unexpected_error');
      expect(JSON.stringify((failure as DeliveryError).context)).not.toContain('5125550100');
    });
  });
});
