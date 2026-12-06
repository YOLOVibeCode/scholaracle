import { MessageRecorder, SmsNotSentError, maskedContact } from '@scholaracle/agents';
import type { GuardedSmsSender, IEmailTransport, IMessageLogWriter } from '@scholaracle/agents';
import {
  AppError,
  ERROR_CODES,
  SCHOLARMANCY_SMS_BRAND,
  SENT_SIGN_IN_LINK_LIFETIME_HOURS,
} from '@scholaracle/contracts';
import { textsPromptHtml, textsPromptText } from '../textsPrompt';

export interface IMagicLinkEmailConfig {
  readonly fromEmail: string;
  readonly fromName: string;
}

export interface ISendMagicLinkParams {
  readonly to: string;
  readonly loginUrl: string;
  readonly recipientName?: string;
  /**
   * The account the link is sent to, when the caller knows it. Otherwise an emailed link is
   * matched to the account with that address, if there is one.
   */
  readonly recipientUserId?: string;
  /** The account that asked for it: the history row is kept under it when nobody else's. */
  readonly senderUserId?: string;
  /** The children the link is for. */
  readonly studentIds?: readonly string[];
  /**
   * Settings at the mobile number and text opt-in. When set, the email asks the person to add
   * a number and turn texts on (`textsPromptUrlFor`): only for an adult whose texts are not on.
   */
  readonly textsSettingsUrl?: string;
}

/** What the sender needs to keep each link in the recipient's message history. */
export interface IMagicLinkHistory {
  readonly log: IMessageLogWriter;
  /** The account with this email address, if any. */
  readonly findUserIdByEmail?: (email: string) => Promise<string | undefined>;
}

export interface IMagicLinkSender {
  sendEmail(params: ISendMagicLinkParams): Promise<void>;
  sendSms(params: ISendMagicLinkParams): Promise<void>;
}

/**
 * Sends one-time magic login links via email or consent-gated SMS. Every link it sends is minted
 * as a sent link (MagicLoginLink `sent` / issueForContact), whose lifetime is the same constant
 * the copy states: SENT_SIGN_IN_LINK_LIFETIME_HOURS.
 */
export class MagicLinkSender implements IMagicLinkSender {
  private readonly _recorder?: MessageRecorder;

  constructor(
    private readonly _transport: IEmailTransport,
    private readonly _emailConfig: IMagicLinkEmailConfig,
    private readonly _guardedSms: GuardedSmsSender | null,
    private readonly _history?: IMagicLinkHistory
  ) {
    this._recorder = _history ? new MessageRecorder(_history.log) : undefined;
  }

  public async sendEmail(params: ISendMagicLinkParams): Promise<void> {
    const { to, loginUrl, recipientName, textsSettingsUrl } = params;
    const greeting = recipientName ? `Hi ${recipientName},` : 'Hi,';
    const text = [
      greeting,
      '',
      `You have been sent a one-time sign-in link for ${SCHOLARMANCY_SMS_BRAND}.`,
      `Click the link below to log in (expires in ${SENT_SIGN_IN_LINK_LIFETIME_HOURS} hours):`,
      '',
      loginUrl,
      '',
      ...(textsSettingsUrl ? [...textsPromptText(textsSettingsUrl), ''] : []),
      'If you did not expect this email, you can ignore it.',
    ].join('\n');

    const html = [
      `<p>${greeting}</p>`,
      `<p>You have been sent a one-time sign-in link for ${SCHOLARMANCY_SMS_BRAND}.<br>`,
      `Click the button below to log in (expires in ${SENT_SIGN_IN_LINK_LIFETIME_HOURS} hours):</p>`,
      `<p><a href="${loginUrl}" style="display:inline-block;padding:12px 24px;background:#4f46e5;color:#fff;border-radius:6px;text-decoration:none;font-weight:600;">Sign in to ${SCHOLARMANCY_SMS_BRAND}</a></p>`,
      `<p style="color:#6b7280;font-size:12px;">Or copy this link: ${loginUrl}</p>`,
      textsSettingsUrl ? textsPromptHtml(textsSettingsUrl) : '',
      '<p style="color:#6b7280;font-size:12px;">If you did not expect this email, you can ignore it.</p>',
    ].join('');

    const subject = `Your ${SCHOLARMANCY_SMS_BRAND} sign-in link`;
    try {
      await this._transport.send({
        to,
        from: { email: this._emailConfig.fromEmail, name: this._emailConfig.fromName },
        subject,
        text,
        html,
      });
    } catch (error: unknown) {
      await this._recordEmail(params, subject, text, html, {
        failureReason: error instanceof Error ? error.name : 'send_failed',
      });
      throw error;
    }
    await this._recordEmail(params, subject, text, html, null);
  }

  /** The emailed link's row in the recipient's history (best effort). */
  private async _recordEmail(
    params: ISendMagicLinkParams,
    subject: string,
    text: string,
    html: string,
    failure: { readonly failureReason: string } | null
  ): Promise<void> {
    if (!this._recorder) return;
    const recipientUserId =
      params.recipientUserId ?? (await this._accountByEmail(params.to)) ?? undefined;
    const at = new Date();
    const studentIds = params.studentIds ?? [];
    await this._recorder.record({
      userId: recipientUserId ?? params.senderUserId ?? maskedContact(params.to),
      ...(recipientUserId ? { recipientUserId } : {}),
      channel: 'email',
      type: 'notification',
      subject,
      content: text,
      htmlContent: html,
      recipientEmail: params.to,
      ...(failure === null
        ? { status: 'sent' as const, sentAt: at }
        : { status: 'failed' as const, failedAt: at, failureReason: failure.failureReason }),
      triggeredBy: 'user_action',
      templateName: 'magic_link',
      kind: 'sign_in',
      ...(studentIds.length > 0
        ? { studentIds, relatedEntityType: 'student', relatedEntityId: studentIds[0] }
        : {}),
      createdAt: at,
    });
  }

  private async _accountByEmail(email: string): Promise<string | undefined> {
    try {
      return await this._history?.findUserIdByEmail?.(email.trim().toLowerCase());
    } catch {
      return undefined;
    }
  }

  /**
   * @throws {AppError} when the link was not texted, with a sentence for the person who asked
   */
  public async sendSms(params: ISendMagicLinkParams): Promise<void> {
    if (!this._guardedSms) {
      throw new AppError('Texts are not available right now. Send the link by email instead.', {
        status: 503,
        code: ERROR_CODES.EXTERNAL_SERVICE_ERROR,
      });
    }
    const { to, loginUrl } = params;
    // Short copy keeps brand + link + STOP in one segment (see ensureBrandSmsBody).
    const body = `Sign-in link (expires in ${SENT_SIGN_IN_LINK_LIFETIME_HOURS}h): ${loginUrl}`;
    try {
      // The gate keeps the history row (sent, or failed with the reason).
      await this._guardedSms.sendTransactional(to, body, {
        userId: params.recipientUserId ?? params.senderUserId,
        recipientUserId: params.recipientUserId,
        studentIds: params.studentIds,
        kind: 'sign_in',
        templateName: 'magic_link',
        triggeredBy: 'system',
      });
    } catch (error: unknown) {
      throw error instanceof SmsNotSentError ? linkNotTexted(error) : error;
    }
  }
}

/**
 * A sign-in link that was not texted, as an answer for the person who asked for it. The
 * number is one they typed: it may be anybody's, so the sentence says what they can do,
 * and neither the number nor the reason's code is in it.
 */
function linkNotTexted(failure: SmsNotSentError): AppError {
  if (failure.reason === 'no_consent') {
    return new AppError(
      'That number has not turned on texts from Scholarmancy. Send the link by email instead.',
      { status: 409, code: ERROR_CODES.CONFLICT }
    );
  }
  if (failure.reason === 'opted_out') {
    return new AppError(
      'That number has opted out of texts from Scholarmancy. Send the link by email instead.',
      { status: 409, code: ERROR_CODES.CONFLICT }
    );
  }
  if (failure.kind === 'recipient') {
    return new AppError('That is not a number we can text. Send the link by email instead.', {
      status: 400,
      code: ERROR_CODES.VALIDATION_ERROR,
    });
  }
  if (failure.kind === 'rate_limited') {
    return new AppError('Too many texts to that number for now. Try again later.', {
      status: 429,
      code: ERROR_CODES.RATE_LIMITED,
    });
  }
  return new AppError('The link could not be texted. Try again later, or send it by email.', {
    status: 503,
    code: ERROR_CODES.EXTERNAL_SERVICE_ERROR,
  });
}
