import { INotificationDelivery } from '@scholaracle/interfaces';
import {
  Notification,
  DeliveryResult,
  NotificationChannel,
  DeliveryError,
} from '@scholaracle/contracts';
import { SmsNotSentError, type GuardedSmsSender } from '../../sms/GuardedSmsSender';
import { buildAlertSmsBody } from '../../sms/alertSmsTemplates';
import { messageKindOf, studentIdsOf } from '../../messages/messageRecord';

export interface ISmsDeliveryOptions {
  /** Web origin for the details link; defaults to BASE_URL, then https://scholarmancy.com. */
  readonly webOrigin?: string;
}

function resolveWebOrigin(): string {
  return (
    process.env['BASE_URL'] ||
    process.env['WEB_URL'] ||
    process.env['NEXT_PUBLIC_APP_URL'] ||
    'https://scholarmancy.com'
  );
}

/**
 * SMS delivery via GuardedSmsSender (Noctusoft relay, consent-gated). Texts use their own
 * one-segment GSM-7 templates (sms/alertSmsTemplates), never the email body.
 */
export class SMSDelivery implements INotificationDelivery {
  private readonly _webOrigin: string;

  constructor(
    private readonly _guarded: GuardedSmsSender,
    options: ISmsDeliveryOptions = {}
  ) {
    this._webOrigin = options.webOrigin ?? resolveWebOrigin();
  }

  public supports(channel: NotificationChannel): boolean {
    return channel === NotificationChannel.SMS;
  }

  /**
   * Send the text for one notification. `userId` is the phone number; `recipientUserId`,
   * when the job carries it, is the account the text is logged for.
   *
   * It ends in one of three ways, which is what the deliver worker acts on:
   * - sent: a successful result;
   * - it cannot be sent however often it is tried (no consent, opted out, not a number,
   *   refused, rate limited): a result that says why, as a code, and is not tried again;
   * - the relay could not be reached: thrown, so the queue tries again.
   *
   * The gate keeps the history row of a text it sent or refused, so both results say
   * `recorded`; a thrown failure has no row yet.
   */
  public async deliver(notification: Notification): Promise<DeliveryResult> {
    try {
      const smsBody = buildAlertSmsBody(
        {
          triggerType: notification.triggerType,
          triggerData: notification.triggerData,
          subject: notification.subject,
        },
        this._webOrigin
      );
      const data =
        typeof notification.triggerData === 'object' && notification.triggerData !== null
          ? (notification.triggerData as Readonly<Record<string, unknown>>)
          : {};
      const result = await this._guarded.sendTransactional(notification.userId, smsBody, {
        userId: notification.recipientUserId,
        recipientUserId: notification.recipientUserId,
        studentIds: studentIdsOf(notification.studentId, data['studentId']),
        kind: messageKindOf(notification),
        ...(typeof data['alertId'] === 'string' ? { alertId: data['alertId'] } : {}),
        relatedEntityType: notification.relatedEntityType,
        relatedEntityId: notification.relatedEntityId,
        subject: notification.subject,
        templateName: `sms_${notification.triggerType}`,
        triggeredBy: 'system',
      });
      return {
        success: true,
        channel: NotificationChannel.SMS,
        messageId: result.messageId,
        deliveredAt: new Date(),
        recorded: true,
      };
    } catch (error) {
      if (error instanceof SmsNotSentError && error.kind !== 'unavailable') {
        return {
          success: false,
          channel: NotificationChannel.SMS,
          error: error.reason,
          recorded: true,
        };
      }
      if (error instanceof DeliveryError) {
        throw error;
      }
      // What an unexpected error says is not kept: it can quote the number it choked on.
      throw new DeliveryError('SMS not sent: unexpected_error', NotificationChannel.SMS, {
        notificationId: notification.id,
      });
    }
  }
}
