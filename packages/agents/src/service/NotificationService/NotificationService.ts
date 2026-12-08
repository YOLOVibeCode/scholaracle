import type { INotificationAgent } from '@scholaracle/interfaces';
import type {
  IEmailDigestPendingItem,
  INotificationDecisionRecorder,
  NotificationDecisionChannel,
  NotificationDecisionOutcome,
  NotificationDecisionReason,
} from '@scholaracle/database';
import { StudentNotificationGenerator } from '../../generators/StudentNotificationGenerator';
import { ParentNotificationGenerator } from '../../generators/ParentNotificationGenerator';
import { DeliveryRouter } from '../../delivery/DeliveryRouter';
import { MongoQueue } from '../../queue/MongoQueue';
import {
  shouldNotifyStudent,
  shouldNotifyParent,
  shouldDeliverToAgent,
} from '../../config/alert-audience';
import {
  Alert,
  AlertType,
  Notification,
  DeliveryResult,
  AgentType,
  NotificationPriority,
  NotificationChannel,
  type INotificationPayload,
} from '@scholaracle/contracts';

/**
 * Alert types that go out at once on every channel, whatever the recipient's digest
 * settings say. A student asking for help is a conversation the adults should have today,
 * not a line in tomorrow's summary (student review spec §3.2).
 */
const IMMEDIATE_ALERT_TYPES: ReadonlySet<string> = new Set([AlertType.STUDENT_NEEDS_HELP]);

function sendsAtOnce(alert: Alert): boolean {
  return IMMEDIATE_ALERT_TYPES.has(alert.type);
}

/**
 * Alert types whose texts always wait out the person's quiet hours, whatever their severity
 * and the "let urgent alerts through" choice. Missing work is raised as critical, but a text
 * about it at night helps nobody: it goes when quiet hours end.
 */
const TEXTS_WAIT_FOR_MORNING: ReadonlySet<string> = new Set([AlertType.MISSING_ASSIGNMENT]);

/** The severity a text's quiet-hours check is asked with (see TEXTS_WAIT_FOR_MORNING). */
function quietHoursSeverity(alert: Alert): string {
  return TEXTS_WAIT_FOR_MORNING.has(alert.type) ? 'info' : alert.severity;
}

export interface IResolvedRecipient {
  parentEmail?: string;
  parentPhone?: string;
  /** This person's account id: digest preference lookup and the target of their push. */
  userId?: string;
  /** Deliver push to this person's own devices (needs `userId`). */
  push?: boolean;
  /** Alert types this person wants for the student; unset or empty = all. */
  alertTypes?: readonly string[];
  /** Distinguishes student (alertEmail) from parents (owner + sharedWith) for routing. */
  recipientType?: 'parent' | 'student';
  /**
   * How this person chose to hear about this student: `now` sends as it happens (their quiet
   * hours still hold email and push), `digest` keeps email for their digest and texts for
   * their text summary and sends no push. Unset: their account-wide settings decide.
   */
  delivery?: 'now' | 'digest';
}

/** Whether a recipient wants alerts of this type (sharing-spec §4.5; unset or empty = all). */
function wantsAlertType(recipient: IResolvedRecipient, alertType: string): boolean {
  const types = recipient.alertTypes;
  return !types || types.length === 0 || types.includes(alertType);
}

/**
 * The legacy "no resolver" call passes a single empty `{}` so the notification goes to its own
 * `userId` as-is. Only that exact sentinel keeps the legacy behaviour; a resolved person with
 * an account but no email/phone (push-only) is a real recipient and must never fall into it.
 */
function isLegacySentinel(recipients: readonly IResolvedRecipient[]): boolean {
  if (recipients.length !== 1) return false;
  const r = recipients[0]!;
  return !r.parentEmail && !r.parentPhone && !r.push && !r.userId;
}

/** Does this recipient get a push of their own? Only people with an account do. */
function wantsPush(
  recipient: IResolvedRecipient
): recipient is IResolvedRecipient & { userId: string } {
  return recipient.push === true && typeof recipient.userId === 'string' && recipient.userId !== '';
}

/**
 * Does this recipient get a text of their own? A number is on a resolved recipient only
 * when the person chose text. The account is needed as well: their daily digest and quiet
 * hours are read from it, and the history of the text is kept for it.
 */
function wantsText(
  recipient: IResolvedRecipient
): recipient is IResolvedRecipient & { parentPhone: string; userId: string } {
  return (
    typeof recipient.parentPhone === 'string' &&
    recipient.parentPhone !== '' &&
    typeof recipient.userId === 'string' &&
    recipient.userId !== ''
  );
}

/** @deprecated Use IResolvedRecipient (singular). Kept for backwards compat. */
export type IResolvedRecipients = IResolvedRecipient;

export interface ISmsDigestPreference {
  readonly enabled: boolean;
  readonly time?: string;
}

export interface INotificationServiceSmsDigestOptions {
  readonly getSmsDigestPreference?: (userId: string) => Promise<ISmsDigestPreference | null>;
  readonly enqueueSmsForDigest?: (
    userId: string,
    phone: string,
    subject: string,
    body: string,
    /** The child the alert is about; the summary's history row names the children. */
    studentId?: string
  ) => Promise<void>;
  /**
   * For a text that goes at once: the time before which this person is not to be texted
   * (their quiet hours), or null when it can go now. `severity` is the alert's.
   */
  readonly getTextNotBefore?: (userId: string, severity: string) => Promise<Date | null>;
}

export interface IEmailDigestPreference {
  readonly enabled: boolean;
  readonly time?: string;
  readonly frequency?: 'minimal' | 'balanced' | 'proactive';
}

export interface INotificationServiceEmailDigestOptions {
  readonly getEmailDigestPreference?: (userId: string) => Promise<IEmailDigestPreference | null>;
  readonly enqueueEmailForDigest?: (item: IEmailDigestPendingItem) => Promise<void>;
  readonly dashboardBaseUrl?: string;
  /**
   * The end of this person's quiet hours when they are in them, else null. Email and push
   * that do not have to go at once are held until then.
   */
  readonly getEmailPushNotBefore?: (userId: string) => Promise<Date | null>;
}

export interface IProcessAlertResult {
  readonly studentNotification: Notification;
  readonly parentNotification: Notification;
  readonly deliveryResults: readonly DeliveryResult[];
}

export interface IProcessAlertEnqueueDeliverResult {
  readonly notifications: Notification[];
  readonly deliveryJobIds: string[];
}

/**
 * Orchestrates notification generation and delivery.
 * Generates notifications for both student and parent, then delivers through all specified channels.
 * When SMS digest options are provided, SMS for recipients with digest enabled are queued for daily batch.
 */
export class NotificationService {
  private readonly _studentGenerator?: StudentNotificationGenerator;
  private readonly _parentGenerator?: ParentNotificationGenerator;
  private readonly _agents?: readonly INotificationAgent[];
  private readonly _deliveryRouter: DeliveryRouter;
  private readonly _smsDigestOptions?: INotificationServiceSmsDigestOptions;
  private readonly _emailDigestOptions?: INotificationServiceEmailDigestOptions;
  private _decisions?: INotificationDecisionRecorder;

  constructor(
    agents: readonly INotificationAgent[],
    deliveryRouter: DeliveryRouter,
    smsDigestOptions?: INotificationServiceSmsDigestOptions,
    emailDigestOptions?: INotificationServiceEmailDigestOptions
  );
  constructor(
    studentGenerator: StudentNotificationGenerator,
    parentGenerator: ParentNotificationGenerator,
    deliveryRouter: DeliveryRouter,
    smsDigestOptions?: INotificationServiceSmsDigestOptions,
    emailDigestOptions?: INotificationServiceEmailDigestOptions
  );
  constructor(
    first: StudentNotificationGenerator | readonly INotificationAgent[],
    second: ParentNotificationGenerator | DeliveryRouter,
    third?: DeliveryRouter | INotificationServiceSmsDigestOptions,
    fourth?: INotificationServiceSmsDigestOptions | INotificationServiceEmailDigestOptions,
    fifth?: INotificationServiceEmailDigestOptions
  ) {
    if (Array.isArray(first)) {
      this._agents = first;
      this._deliveryRouter = second as DeliveryRouter;
      this._smsDigestOptions = third as INotificationServiceSmsDigestOptions | undefined;
      this._emailDigestOptions = fourth as INotificationServiceEmailDigestOptions | undefined;
      this._studentGenerator = undefined;
      this._parentGenerator = undefined;
    } else {
      this._studentGenerator = first as StudentNotificationGenerator;
      this._parentGenerator = second as ParentNotificationGenerator;
      this._deliveryRouter = third as DeliveryRouter;
      this._smsDigestOptions = fourth as INotificationServiceSmsDigestOptions | undefined;
      this._emailDigestOptions = fifth;
      this._agents = undefined;
    }
  }

  /** Where to write why each alert was sent, held, kept for a digest or skipped. Optional. */
  public useDecisionRecorder(recorder: INotificationDecisionRecorder): this {
    this._decisions = recorder;
    return this;
  }

  /** Writes one routing decision. Never throws: explaining a delivery must not stop it. */
  private async _note(
    alert: Alert,
    recipient: IResolvedRecipient,
    recipientKind: 'parent' | 'student',
    channel: NotificationDecisionChannel,
    outcome: NotificationDecisionOutcome,
    reason: NotificationDecisionReason,
    until?: Date | null
  ): Promise<void> {
    if (!this._decisions) return;
    try {
      await this._decisions.record({
        studentId: alert.studentId,
        alertType: String(alert.type),
        severity: String(alert.severity),
        recipientKind,
        ...(recipient.userId ? { recipientUserId: recipient.userId } : {}),
        channel,
        outcome,
        reason,
        ...(until ? { until } : {}),
        at: new Date(),
      });
    } catch {
      // The record is a convenience; the delivery goes on.
    }
  }

  /**
   * If SMS digest is enabled for this recipient, enqueue for digest and record result; return true.
   * Otherwise return false so caller sends immediately.
   */
  private async _tryDeferSmsToDigest(
    channel: NotificationChannel,
    recipient: IResolvedRecipient,
    parentNotification: Notification,
    deliveryResults: DeliveryResult[]
  ): Promise<boolean> {
    if (
      channel !== NotificationChannel.SMS ||
      !recipient.userId ||
      !recipient.parentPhone ||
      !this._smsDigestOptions?.getSmsDigestPreference ||
      !this._smsDigestOptions?.enqueueSmsForDigest
    )
      return false;
    const pref = await this._smsDigestOptions.getSmsDigestPreference(recipient.userId);
    if (!pref?.enabled) return false;
    await this._smsDigestOptions.enqueueSmsForDigest(
      recipient.userId,
      recipient.parentPhone,
      parentNotification.subject,
      parentNotification.body,
      parentNotification.studentId
    );
    deliveryResults.push({
      success: true,
      channel: NotificationChannel.SMS,
      messageId: 'digest-deferred',
      deliveredAt: new Date(),
    });
    return true;
  }

  /**
   * Process an alert by generating and delivering notifications.
   *
   * Supports multiple parents: pass an array of resolvedRecipients to
   * broadcast the same parent notification to all parents/guardians.
   *
   * @param alert - The alert to process
   * @param resolvedRecipients - Optional resolved parent email/phone(s) for delivery.
   *   Pass a single object for one parent, or an array for multi-parent broadcast.
   * @returns Result containing notifications and delivery results
   * @throws {DeliveryError} If delivery fails for any channel
   */
  // eslint-disable-next-line complexity
  public async processAlert(
    alert: Alert,
    resolvedRecipients?: IResolvedRecipient | readonly IResolvedRecipient[]
  ): Promise<IProcessAlertResult> {
    if (this._agents) {
      return this._processAlertWithAgents(alert);
    }

    const studentNotification = this._studentGenerator!.generate(alert);
    const parentNotification = this._parentGenerator!.generate(alert);

    const deliveryResults: DeliveryResult[] = [];

    if (shouldNotifyStudent(alert.type)) {
      for (const channel of studentNotification.channels) {
        const result = await this._deliveryRouter.route(studentNotification, channel);
        deliveryResults.push(result);
      }
      studentNotification.markSent();
    }

    if (shouldNotifyParent(alert.type)) {
      // Normalize to array for multi-parent broadcast
      const recipients: readonly IResolvedRecipient[] = resolvedRecipients
        ? Array.isArray(resolvedRecipients)
          ? resolvedRecipients
          : [resolvedRecipients]
        : [{}]; // empty = use parentNotification.userId as-is

      const isDefaultSingleRecipient = isLegacySentinel(recipients);
      for (const recipient of recipients) {
        if (!wantsAlertType(recipient, alert.type)) continue;
        for (const channel of parentNotification.channels) {
          if (
            channel === NotificationChannel.EMAIL &&
            !recipient.parentEmail &&
            !isDefaultSingleRecipient
          )
            continue;
          if (
            channel === NotificationChannel.SMS &&
            !recipient.parentPhone &&
            !isDefaultSingleRecipient
          )
            continue;
          // Push is per person (each recipient's own devices); routed after the channel loop.
          if (channel === NotificationChannel.PUSH && !isDefaultSingleRecipient) continue;
          const to =
            channel === NotificationChannel.EMAIL
              ? (recipient.parentEmail ?? parentNotification.userId)
              : channel === NotificationChannel.SMS
                ? (recipient.parentPhone ?? parentNotification.userId)
                : parentNotification.userId;

          const deferred = sendsAtOnce(alert)
            ? false
            : await this._tryDeferSmsToDigest(
                channel,
                recipient,
                parentNotification,
                deliveryResults
              );
          if (deferred) continue;

          const notifToSend =
            to !== parentNotification.userId
              ? this._cloneFor(parentNotification, to)
              : parentNotification;
          const result = await this._deliveryRouter.route(notifToSend, channel);
          deliveryResults.push(result);
        }
        if (wantsPush(recipient)) {
          const pushNotif = this._cloneFor(parentNotification, recipient.userId);
          deliveryResults.push(
            await this._deliveryRouter.route(pushNotif, NotificationChannel.PUSH)
          );
        }
      }
      parentNotification.markSent();
    }

    return {
      studentNotification,
      parentNotification,
      deliveryResults,
    };
  }

  /** Same content addressed to another person (email, phone or account id). */
  private _cloneFor(notification: Notification, userId: string): Notification {
    return new Notification({
      agentType: notification.agentType,
      studentId: notification.studentId,
      userId,
      subject: notification.subject,
      body: notification.body,
      priority: notification.priority,
      triggerType: notification.triggerType,
      triggerData: notification.triggerData,
      channels: notification.channels,
      actions: notification.actions,
      messageKind: notification.messageKind,
      relatedEntityType: notification.relatedEntityType,
      relatedEntityId: notification.relatedEntityId,
    });
  }

  private async _processAlertWithAgents(alert: Alert): Promise<IProcessAlertResult> {
    const deliveryResults: DeliveryResult[] = [];
    const notifications: Notification[] = [];

    for (const agent of this._agents!) {
      if (!agent.handles(alert)) continue;
      const notification = agent.generate(alert);
      if (!shouldDeliverToAgent(alert.type, notification.agentType)) continue;
      for (const channel of notification.channels) {
        const result = await this._deliveryRouter.route(notification, channel);
        deliveryResults.push(result);
      }
      notification.markSent();
      notifications.push(notification);
    }

    const studentNotification =
      notifications.find((n) => n.agentType === AgentType.STUDENT) ?? notifications[0];
    const parentNotification =
      notifications.find((n) => n.agentType === AgentType.PARENT) ?? notifications[0];

    if (!studentNotification || !parentNotification) {
      const placeholder = new Notification({
        agentType: AgentType.STUDENT,
        studentId: alert.studentId,
        userId: alert.studentId,
        subject: '',
        body: '',
        priority: NotificationPriority.MEDIUM,
        triggerType: alert.type,
      });
      return {
        studentNotification: studentNotification ?? placeholder,
        parentNotification: parentNotification ?? placeholder,
        deliveryResults,
      };
    }

    return {
      studentNotification,
      parentNotification,
      deliveryResults,
    };
  }

  /**
   * Two-phase: generate notifications only and enqueue one deliver job per (recipient, channel).
   * Bakes resolved email/phone into payload.userId so deliver worker needs no DB lookup.
   */
  public async processAlertEnqueueDeliver(
    alert: Alert,
    queue: MongoQueue,
    resolvedRecipients?: IResolvedRecipient | readonly IResolvedRecipient[]
  ): Promise<IProcessAlertEnqueueDeliverResult> {
    if (!this._agents) {
      throw new Error('processAlertEnqueueDeliver requires agent-based NotificationService');
    }
    const notifications: Notification[] = [];
    const deliveryJobIds: string[] = [];

    const recipients: readonly IResolvedRecipient[] = resolvedRecipients
      ? Array.isArray(resolvedRecipients)
        ? resolvedRecipients
        : [resolvedRecipients]
      : [{}];
    const isDefaultSingleRecipient = isLegacySentinel(recipients);
    // Without a text service (no key) nothing is queued or kept for a text.
    const canText = this._deliveryRouter.supports(NotificationChannel.SMS);

    for (const agent of this._agents) {
      if (!agent.handles(alert)) continue;
      const notification = agent.generate(alert);
      if (!shouldDeliverToAgent(alert.type, notification.agentType)) continue;
      notifications.push(notification);
    }

    const studentNotification =
      notifications.find((n) => n.agentType === AgentType.STUDENT) ?? notifications[0];
    const parentNotification =
      notifications.find((n) => n.agentType === AgentType.PARENT) ?? studentNotification;

    for (const recipient of recipients) {
      const useStudent = recipient.recipientType === 'student';
      const kind = useStudent ? 'student' : 'parent';
      if (useStudent && !shouldNotifyStudent(alert.type)) {
        await this._note(alert, recipient, kind, 'all', 'skipped', 'type-not-for-student');
        continue;
      }
      if (!useStudent && !shouldNotifyParent(alert.type)) {
        await this._note(alert, recipient, kind, 'all', 'skipped', 'type-not-for-parent');
        continue;
      }
      if (!wantsAlertType(recipient, alert.type)) {
        await this._note(alert, recipient, kind, 'all', 'skipped', 'type-not-chosen');
        continue;
      }
      const notification = useStudent
        ? (studentNotification ?? parentNotification)
        : (parentNotification ?? studentNotification);
      if (!notification) continue;

      const basePayload = this._serializeNotification(notification);
      const mayDefer = !sendsAtOnce(alert);
      // This person keeps everything about this student for their digest. Only when there is
      // an emailed digest to keep it for: a push-only person who chose it still gets the push.
      const keepsForDigest =
        mayDefer &&
        recipient.delivery === 'digest' &&
        Boolean(recipient.userId && recipient.parentEmail) &&
        this._emailDigestOptions?.enqueueEmailForDigest !== undefined;
      // Email and push wait out this person's quiet hours (texts have their own check).
      const notBefore =
        recipient.userId && !isDefaultSingleRecipient
          ? await this._emailPushNotBefore(alert, recipient.userId)
          : null;

      for (const channel of notification.channels) {
        if (
          channel === NotificationChannel.EMAIL &&
          !recipient.parentEmail &&
          !isDefaultSingleRecipient
        ) {
          await this._note(alert, recipient, kind, 'email', 'skipped', 'no-email-address');
          continue;
        }
        // Text and push are per person (their own number, their own devices), whatever the
        // notification lists: both are enqueued after the channel loop.
        if (channel === NotificationChannel.SMS && !isDefaultSingleRecipient) continue;
        if (channel === NotificationChannel.PUSH && !isDefaultSingleRecipient) continue;

        if (
          mayDefer &&
          recipient.delivery !== 'now' &&
          channel === NotificationChannel.EMAIL &&
          recipient.userId &&
          recipient.parentEmail
        ) {
          const deferred = keepsForDigest
            ? await this._deferEmailToDigest(alert, recipient, notification)
            : await this._tryDeferEmailToDigestEnqueue(alert, recipient, notification);
          if (deferred) {
            await this._note(
              alert,
              recipient,
              kind,
              'email',
              'digest',
              recipient.delivery === 'digest' ? 'child-digest' : 'account-digest'
            );
            continue;
          }
        }

        const to =
          channel === NotificationChannel.EMAIL
            ? (recipient.parentEmail ?? notification.userId)
            : notification.userId;

        // The person's account goes with the copy, so its history row is theirs.
        const recipientUserId =
          channel === NotificationChannel.EMAIL && recipient.parentEmail && recipient.userId
            ? recipient.userId
            : undefined;
        const payload: INotificationPayload = {
          ...basePayload,
          userId: to,
          ...(recipientUserId !== undefined ? { recipientUserId } : {}),
        };
        const jobId = await queue.add(
          'deliver',
          'deliver-one',
          { notificationPayload: payload, channel },
          { maxAttempts: 5, ...(notBefore !== null ? { scheduledFor: notBefore } : {}) }
        );
        deliveryJobIds.push(jobId);
        await this._note(
          alert,
          recipient,
          kind,
          channel,
          notBefore !== null ? 'held' : 'queued',
          notBefore !== null ? 'quiet-hours' : 'sent',
          notBefore
        );
      }

      if (!useStudent) {
        if (!wantsText(recipient)) {
          await this._note(alert, recipient, kind, 'sms', 'skipped', 'no-text-number-or-consent');
        } else if (!canText) {
          await this._note(alert, recipient, kind, 'sms', 'skipped', 'texts-unavailable');
        } else {
          const jobId = await this._enqueueText(alert, queue, basePayload, recipient);
          if (jobId !== null) deliveryJobIds.push(jobId);
        }
      }

      // A person who keeps this student for their digest gets no push: the digest tells them.
      if (!useStudent) {
        if (!wantsPush(recipient)) {
          await this._note(alert, recipient, kind, 'push', 'skipped', 'push-not-chosen');
        } else if (keepsForDigest) {
          await this._note(alert, recipient, kind, 'push', 'digest', 'push-kept-for-digest');
        } else {
          deliveryJobIds.push(
            await this._enqueuePush(queue, basePayload, recipient.userId, notBefore)
          );
          await this._note(
            alert,
            recipient,
            kind,
            'push',
            notBefore !== null ? 'held' : 'queued',
            notBefore !== null ? 'quiet-hours' : 'sent',
            notBefore
          );
        }
      }
    }

    if (studentNotification) studentNotification.markSent();
    if (parentNotification) parentNotification.markSent();

    return { notifications, deliveryJobIds };
  }

  /**
   * One text for this person, to their own number. It is kept for their daily text summary
   * when they have one, unless the alert is one that goes at once. A text that goes at once
   * still waits until their quiet hours end; one about missing work waits even when the
   * person lets urgent alerts through (TEXTS_WAIT_FOR_MORNING).
   *
   * @returns the deliver job's id, or null when the text was kept for the summary
   */
  private async _enqueueText(
    alert: Alert,
    queue: MongoQueue,
    basePayload: INotificationPayload,
    recipient: IResolvedRecipient & { parentPhone: string; userId: string }
  ): Promise<string | null> {
    if (!sendsAtOnce(alert) && recipient.delivery !== 'now') {
      const kept =
        recipient.delivery === 'digest'
          ? await this._deferSmsToDigest(
              recipient,
              basePayload.subject,
              basePayload.body,
              basePayload.studentId
            )
          : await this._tryDeferSmsToDigestEnqueue(
              recipient,
              basePayload.subject,
              basePayload.body,
              basePayload.studentId
            );
      if (kept) {
        await this._note(
          alert,
          recipient,
          'parent',
          'sms',
          'digest',
          recipient.delivery === 'digest' ? 'child-digest' : 'account-digest'
        );
        return null;
      }
    }
    const notBefore =
      (await this._smsDigestOptions?.getTextNotBefore?.(
        recipient.userId,
        quietHoursSeverity(alert)
      )) ?? null;
    await this._note(
      alert,
      recipient,
      'parent',
      'sms',
      notBefore !== null ? 'held' : 'queued',
      notBefore !== null ? 'quiet-hours' : 'sent',
      notBefore
    );
    const payload: INotificationPayload = {
      ...basePayload,
      userId: recipient.parentPhone,
      recipientUserId: recipient.userId,
    };
    return queue.add(
      'deliver',
      'deliver-one',
      { notificationPayload: payload, channel: NotificationChannel.SMS },
      { maxAttempts: 5, ...(notBefore !== null ? { scheduledFor: notBefore } : {}) }
    );
  }

  /** One push deliver job addressed to this person's account (their registered devices). */
  private async _enqueuePush(
    queue: MongoQueue,
    basePayload: INotificationPayload,
    userId: string,
    notBefore: Date | null = null
  ): Promise<string> {
    const payload: INotificationPayload = { ...basePayload, userId, recipientUserId: userId };
    return queue.add(
      'deliver',
      'deliver-one',
      { notificationPayload: payload, channel: NotificationChannel.PUSH },
      { maxAttempts: 5, ...(notBefore !== null ? { scheduledFor: notBefore } : {}) }
    );
  }

  /**
   * When this person's email and push may go: the end of their quiet hours, or null for now.
   * Quiet hours hold every email and push except an alert that goes at once (a child asking
   * for help), which goes now as it always has. The critical-alert exception is for texts
   * only: missing work is not an emergency, so its email and push wait for morning.
   */
  private async _emailPushNotBefore(alert: Alert, userId: string): Promise<Date | null> {
    if (sendsAtOnce(alert)) return null;
    const lookup = this._emailDigestOptions?.getEmailPushNotBefore;
    return lookup ? ((await lookup(userId)) ?? null) : null;
  }

  /** Keeps this text for the person's daily text summary, whatever their account says. */
  private async _deferSmsToDigest(
    recipient: IResolvedRecipient,
    subject: string,
    body: string,
    studentId?: string
  ): Promise<boolean> {
    const enqueue = this._smsDigestOptions?.enqueueSmsForDigest;
    if (!recipient.userId || !recipient.parentPhone || !enqueue) return false;
    await enqueue(recipient.userId, recipient.parentPhone, subject, body, studentId);
    return true;
  }

  /** Returns true if SMS was deferred to digest; caller should not enqueue deliver job. */
  private async _tryDeferSmsToDigestEnqueue(
    recipient: IResolvedRecipient,
    subject: string,
    body: string,
    studentId?: string
  ): Promise<boolean> {
    if (
      !recipient.userId ||
      !recipient.parentPhone ||
      !this._smsDigestOptions?.getSmsDigestPreference ||
      !this._smsDigestOptions?.enqueueSmsForDigest
    )
      return false;
    const pref = await this._smsDigestOptions.getSmsDigestPreference(recipient.userId);
    if (!pref?.enabled) return false;
    await this._smsDigestOptions.enqueueSmsForDigest(
      recipient.userId,
      recipient.parentPhone,
      subject,
      body,
      studentId
    );
    return true;
  }

  /** Returns true if email was deferred to digest; caller should not enqueue deliver job. */
  private async _tryDeferEmailToDigestEnqueue(
    alert: Alert,
    recipient: IResolvedRecipient,
    notification: Notification
  ): Promise<boolean> {
    if (
      !recipient.userId ||
      !recipient.parentEmail ||
      !this._emailDigestOptions?.getEmailDigestPreference ||
      !this._emailDigestOptions?.enqueueEmailForDigest
    )
      return false;
    const pref = await this._emailDigestOptions.getEmailDigestPreference(recipient.userId);
    if (!pref?.enabled) return false;
    const frequency = pref.frequency ?? 'balanced';
    if (frequency === 'proactive') return false;
    const severity = alert.severity ?? 'info';
    // 'minimal' batches ALL alerts into digest (including critical)
    if (frequency !== 'minimal') {
      if (severity === 'critical') return false;
      if (frequency === 'balanced' && severity !== 'warning' && severity !== 'info') return false;
    }
    return this._deferEmailToDigest(alert, recipient, notification);
  }

  /**
   * Keeps this email for the person's digest, whatever their account-wide settings say: they
   * chose the digest for this student. False when there is no digest to keep it for.
   */
  private async _deferEmailToDigest(
    alert: Alert,
    recipient: IResolvedRecipient,
    notification: Notification
  ): Promise<boolean> {
    if (
      !recipient.userId ||
      !recipient.parentEmail ||
      !this._emailDigestOptions?.enqueueEmailForDigest
    ) {
      return false;
    }
    const severity = alert.severity ?? 'info';
    const relatedData = (alert.relatedData ?? {}) as Record<string, unknown>;
    const dashboardUrl = this._emailDigestOptions.dashboardBaseUrl
      ? `${this._emailDigestOptions.dashboardBaseUrl}/dashboard/students/${notification.studentId}/workflow`
      : undefined;
    const item: IEmailDigestPendingItem = {
      userId: recipient.userId,
      recipientEmail: recipient.parentEmail,
      alertType: alert.type,
      severity,
      subject: notification.subject,
      body: notification.body,
      studentName: (relatedData['studentName'] as string) ?? undefined,
      courseName: (relatedData['course'] as string) ?? undefined,
      assignmentTitle: (relatedData['title'] as string) ?? undefined,
      dashboardUrl,
      recipientType: recipient.recipientType,
      studentId: notification.studentId,
      courseExternalId: (relatedData['courseExternalId'] as string) ?? undefined,
      assignmentExternalId: (relatedData['assignmentExternalId'] as string) ?? undefined,
      createdAt: new Date(),
    };
    await this._emailDigestOptions.enqueueEmailForDigest(item);
    return true;
  }

  /**
   * Two-phase: deliver a single (notification, channel) from a deliver job payload.
   */
  public async deliverOne(
    payload: INotificationPayload,
    channel: NotificationChannel
  ): Promise<DeliveryResult> {
    const notification = Notification.fromPayload(payload);
    return this._deliveryRouter.route(notification, channel);
  }

  private _serializeNotification(notification: Notification): INotificationPayload {
    return {
      id: notification.id,
      agentType: notification.agentType,
      studentId: notification.studentId,
      userId: notification.userId,
      subject: notification.subject,
      body: notification.body,
      priority: notification.priority,
      triggerType: notification.triggerType,
      triggerData: notification.triggerData,
      actions: notification.actions,
      channels: notification.channels,
    };
  }

  /**
   * Send a one-off reminder (e.g. agenda item reminder) to a single channel.
   * recipient is email address for EMAIL or phone number for SMS.
   */
  public async sendReminder(
    recipient: string,
    channel: 'email' | 'sms',
    subject: string,
    body: string,
    options?: {
      studentId?: string;
      /** Structured reminder (title, studentName, timeAt) for the SMS template. */
      triggerData?: unknown;
      /** The account the reminder is for; what is logged about a text is logged for it. */
      recipientUserId?: string;
      /** What the reminder is about, kept on its history row (e.g. `agenda_item` + its id). */
      relatedEntityType?: string;
      relatedEntityId?: string;
    }
  ): Promise<DeliveryResult> {
    const notif = new Notification({
      agentType: AgentType.PARENT,
      studentId: options?.studentId ?? 'reminder',
      userId: recipient,
      recipientUserId: options?.recipientUserId,
      subject,
      body,
      priority: NotificationPriority.MEDIUM,
      triggerType: 'agenda_remind',
      triggerData: options?.triggerData,
      channels: [channel === 'email' ? NotificationChannel.EMAIL : NotificationChannel.SMS],
      messageKind: 'reminder',
      relatedEntityType: options?.relatedEntityType,
      relatedEntityId: options?.relatedEntityId,
    });
    const ch = channel === 'email' ? NotificationChannel.EMAIL : NotificationChannel.SMS;
    return this._deliveryRouter.route(notif, ch);
  }
}
