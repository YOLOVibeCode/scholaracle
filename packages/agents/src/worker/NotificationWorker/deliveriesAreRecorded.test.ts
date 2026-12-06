/**
 * Every queued email, text and push ends up once in its recipient's "Messages to you": with
 * the account it went to, the child it is about, and what it was. Texts keep their own row
 * (the text gate writes it), so the worker writes one only for what nobody else did.
 */

import {
  AgentType,
  NotificationChannel,
  NotificationPriority,
  type DeliveryResult,
  type INotificationPayload,
} from '@scholaracle/contracts';
import type { ICommunicationLogData } from '@scholaracle/database';
import type { ObjectId } from 'mongodb';
import { logger } from '../../logger';
import { MessageRecorder } from '../../messages/messageRecord';
import type { MongoQueue, IJob } from '../../queue/MongoQueue';
import type { NotificationService } from '../../service/NotificationService';
import { SmsNotSentError } from '../../sms/GuardedSmsSender';
import { NotificationWorker } from './NotificationWorker';

const OWNER = '5f0000000000000000000001';
const CO_PARENT = '5f0000000000000000000002';
const CHILD = '5f00000000000000000000c1';

function payload(overrides: Partial<INotificationPayload> = {}): INotificationPayload {
  return {
    id: 'n-1',
    agentType: AgentType.PARENT,
    studentId: CHILD,
    userId: 'co.parent@example.com',
    recipientUserId: CO_PARENT,
    subject: 'Pip — Math grade dropped',
    body: "Pip's Math grade dropped from 85% to 72%.",
    priority: NotificationPriority.HIGH,
    triggerType: 'grade_drop',
    ...overrides,
  };
}

function deliverJob(
  channel: NotificationChannel,
  notificationPayload: INotificationPayload,
  attempts = 0
): IJob {
  return {
    _id: { toString: (): string => 'job-1' } as unknown as ObjectId,
    type: 'deliver',
    name: 'deliver-one',
    data: { notificationPayload, channel },
    scheduledFor: new Date(),
    priority: 5,
    status: 'processing',
    attempts,
    maxAttempts: 5,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

describe('the deliver worker keeps each message in its recipient’s history', () => {
  let queue: jest.Mocked<MongoQueue>;
  let deliverOne: jest.Mock<Promise<DeliveryResult>>;
  let create: jest.Mock<Promise<unknown>, [ICommunicationLogData]>;
  let worker: NotificationWorker;

  beforeEach(() => {
    queue = { complete: jest.fn(), fail: jest.fn() } as unknown as jest.Mocked<MongoQueue>;
    deliverOne = jest.fn();
    create = jest.fn().mockResolvedValue({});
    worker = new NotificationWorker(queue, { deliverOne } as unknown as NotificationService, {
      messageRecorder: new MessageRecorder({ create }),
    });
    jest.spyOn(logger, 'warn').mockImplementation(() => undefined);
    jest.spyOn(logger, 'info').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('an email: one sent row for the adult it went to, about the child, as an alert', async () => {
    deliverOne.mockResolvedValue({
      success: true,
      channel: NotificationChannel.EMAIL,
      messageId: 'sg-1',
    });

    await worker.processJob(deliverJob(NotificationChannel.EMAIL, payload()));

    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0]![0]).toMatchObject({
      userId: CO_PARENT,
      recipientUserId: CO_PARENT,
      channel: 'email',
      recipientEmail: 'co.parent@example.com',
      status: 'sent',
      kind: 'alert',
      studentIds: [CHILD],
      providerId: 'sg-1',
      content: "Pip's Math grade dropped from 85% to 72%.",
    });
    expect(queue.complete).toHaveBeenCalledWith('job-1');
  });

  it('a push: the account it went to is the recipient', async () => {
    deliverOne.mockResolvedValue({ success: true, channel: NotificationChannel.PUSH });

    await worker.processJob(
      deliverJob(
        NotificationChannel.PUSH,
        payload({ userId: OWNER, recipientUserId: undefined, triggerType: 'weekly_review' })
      )
    );

    expect(create.mock.calls[0]![0]).toMatchObject({
      userId: OWNER,
      recipientUserId: OWNER,
      channel: 'push',
      kind: 'weekly_review',
      studentIds: [CHILD],
    });
  });

  it('a summary of several missing assignments is kept as one, not as an alert', async () => {
    deliverOne.mockResolvedValue({ success: true, channel: NotificationChannel.EMAIL });

    await worker.processJob(
      deliverJob(
        NotificationChannel.EMAIL,
        payload({ triggerType: 'missing_assignment', triggerData: { missingCount: 4 } })
      )
    );

    expect(create.mock.calls[0]![0]).toMatchObject({ kind: 'missing_summary' });
  });

  it('a nudge is kept as a nudge, a ladder reminder as a reminder', async () => {
    deliverOne.mockResolvedValue({ success: true, channel: NotificationChannel.PUSH });

    await worker.processJob(
      deliverJob(
        NotificationChannel.PUSH,
        payload({ triggerType: 'assignment_reminder', messageKind: 'nudge' })
      )
    );
    await worker.processJob(
      deliverJob(NotificationChannel.PUSH, payload({ triggerType: 'assignment_reminder' }))
    );

    expect(create.mock.calls.map((call) => call[0].kind)).toEqual(['nudge', 'reminder']);
  });

  it('an email that could not go out is kept as failed, with why', async () => {
    deliverOne.mockResolvedValue({
      success: false,
      channel: NotificationChannel.EMAIL,
      error: 'No recipients defined',
    });

    await worker.processJob(deliverJob(NotificationChannel.EMAIL, payload()));

    expect(create.mock.calls[0]![0]).toMatchObject({
      status: 'failed',
      failureReason: 'No recipients defined',
      recipientUserId: CO_PARENT,
    });
    expect(create.mock.calls[0]![0].sentAt).toBeUndefined();
  });

  it('an email to an address with no account is kept under the masked address, for nobody', async () => {
    deliverOne.mockResolvedValue({ success: true, channel: NotificationChannel.EMAIL });

    await worker.processJob(
      deliverJob(
        NotificationChannel.EMAIL,
        payload({ userId: 'pip.alerts@example.com', recipientUserId: undefined })
      )
    );

    const row = create.mock.calls[0]![0];
    expect(row.userId).toBe('p***@example.com');
    expect(row.recipientUserId).toBeUndefined();
  });

  it('a text the gate already kept is not written again', async () => {
    deliverOne.mockResolvedValue({
      success: true,
      channel: NotificationChannel.SMS,
      messageId: 'SM1',
      recorded: true,
    });

    await worker.processJob(
      deliverJob(NotificationChannel.SMS, payload({ userId: '+15125550100' }))
    );

    expect(create).not.toHaveBeenCalled();
  });

  it('an attempt that broke is written only when no attempt is left', async () => {
    const unreachable = new SmsNotSentError('relay_unreachable', 'unavailable');
    deliverOne.mockRejectedValue(unreachable);
    const text = payload({ userId: '+15125550100' });

    await worker.processJob(deliverJob(NotificationChannel.SMS, text, 0));
    await worker.processJob(deliverJob(NotificationChannel.SMS, text, 3));
    expect(create).not.toHaveBeenCalled();

    await worker.processJob(deliverJob(NotificationChannel.SMS, text, 4));

    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0]![0]).toMatchObject({
      channel: 'sms',
      status: 'failed',
      failureReason: 'relay_unreachable',
      recipientUserId: CO_PARENT,
      recipientPhone: '+15125550100',
    });
    expect(queue.fail).toHaveBeenCalledTimes(3);
  });

  it('a history row that cannot be written does not fail the delivery', async () => {
    create.mockRejectedValue(new Error('disk full'));
    deliverOne.mockResolvedValue({ success: true, channel: NotificationChannel.EMAIL });

    await worker.processJob(deliverJob(NotificationChannel.EMAIL, payload()));

    expect(queue.complete).toHaveBeenCalledWith('job-1');
    expect(queue.fail).not.toHaveBeenCalled();
  });
});
