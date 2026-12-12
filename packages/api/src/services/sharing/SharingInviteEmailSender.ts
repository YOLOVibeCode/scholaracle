import { MessageRecorder, maskedContact } from '@scholaracle/agents';
import type { IEmailTransport, IMessageLogWriter } from '@scholaracle/agents';
import type { MessageKind } from '@scholaracle/contracts';
import { buildBrandedEmail } from '../emailTemplate';
import { textsPromptHtml, textsPromptText } from '../textsPrompt';

export interface ISharingEmailFrom {
  readonly fromEmail: string;
  readonly fromName: string;
}

export interface ISharingInviteEmail {
  readonly to: string;
  readonly recipientName?: string;
  readonly inviterName: string;
  /** Display names of every student in the invitation (one email per invite group). */
  readonly studentNames: readonly string[];
  /** The one-time accept link: `${baseUrl}/magic?token=<raw>`. */
  readonly inviteUrl: string;
  /** Web origin for the fallback line ("or sign in at ... and open Invites"). */
  readonly baseUrl: string;
  readonly expiresInDays: number;
  /** The students in the invitation; the history row names them. */
  readonly studentIds?: readonly string[];
  /** Who invited: the row is kept under them while the invitee has no account. */
  readonly senderUserId?: string;
  /**
   * Settings at the mobile number and text opt-in. When set, the email asks the invitee to add
   * a number and turn texts on (`textsPromptUrlFor`): no account yet, or texts not on.
   */
  readonly textsSettingsUrl?: string;
}

export interface ISharingLeftEmail {
  readonly to: string;
  readonly leaverName: string;
  readonly studentName: string;
  readonly baseUrl: string;
  /** The owner's account (the email goes to them) and the student, for the history row. */
  readonly recipientUserId?: string;
  readonly studentId?: string;
}

/** What the sender needs to keep each email in the recipient's message history. */
export interface ISharingEmailHistory {
  readonly log: IMessageLogWriter;
  /** The account with this email address, if any. */
  readonly findUserIdByEmail?: (email: string) => Promise<string | undefined>;
}

interface IHistoryRow {
  readonly kind: MessageKind;
  readonly templateName: string;
  readonly recipientUserId?: string;
  readonly senderUserId?: string;
  readonly studentIds: readonly string[];
}

export interface ISharingAdminGrantedEmail {
  readonly to: string;
  readonly recipientName?: string;
  readonly actorName: string;
  readonly studentName: string;
  readonly baseUrl: string;
}

export interface IRenderedEmail {
  readonly subject: string;
  readonly text: string;
  readonly html: string;
}

export interface ISharingEmailSender {
  /** One email per invitation, listing every student, with one accept button. */
  sendInvite(opts: ISharingInviteEmail): Promise<void>;
  /** Tells the owner that an adult stopped following a student ("Juliana no longer follows Amy"). */
  sendLeftNotice(opts: ISharingLeftEmail): Promise<void>;
  /** Tells an accepted adult they can now admin a student. */
  sendAdminGranted(opts: ISharingAdminGrantedEmail): Promise<void>;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** "Amy", "Amy and Cornelius", "Amy, Cornelius and Graham". */
export function joinNames(names: readonly string[]): string {
  const clean = names.map((n) => n.trim()).filter((n) => n !== '');
  if (clean.length === 0) return 'a student';
  if (clean.length === 1) return clean[0]!;
  return `${clean.slice(0, -1).join(', ')} and ${clean[clean.length - 1]!}`;
}

function trimSlash(url: string): string {
  return url.replace(/\/$/, '');
}

/** Pure renderer so the copy and links are unit-testable without a transport. */
export function renderSharingInviteEmail(opts: ISharingInviteEmail): IRenderedEmail {
  const names = joinNames(opts.studentNames);
  const greeting = opts.recipientName?.trim() ? `Hi ${opts.recipientName.trim()},` : 'Hi,';
  const siteUrl = trimSlash(opts.baseUrl);
  const subject = `${opts.inviterName} invited you to follow ${names} on Scholarmancy`;
  const listHtml = opts.studentNames.map((n) => `<li>${escapeHtml(n)}</li>`).join('');
  const bodyHtml = `
      <p>${escapeHtml(greeting)}</p>
      <p><strong>${escapeHtml(opts.inviterName)}</strong> invited you to follow ${escapeHtml(names)} on Scholarmancy: grades, assignments and alerts, on the web and on your phone.</p>
      <ul>${listHtml}</ul>
      <p><a href="${escapeHtml(opts.inviteUrl)}" style="display:inline-block;padding:12px 24px;background:#4f46e5;color:#fff;border-radius:6px;text-decoration:none;font-weight:600;">Accept invitation</a></p>
      <p style="color:#6b7280;font-size:12px;">This link works once and expires in ${opts.expiresInDays} days. Or sign in at <a href="${escapeHtml(siteUrl)}">${escapeHtml(siteUrl)}</a> and open Invites.</p>
      ${opts.textsSettingsUrl ? textsPromptHtml(opts.textsSettingsUrl) : ''}
      <p style="color:#6b7280;font-size:12px;">If you did not expect this email, you can ignore it.</p>
    `.trim();
  const html = buildBrandedEmail({ title: `Invitation: ${names}`, bodyHtml });
  const text = [
    greeting,
    '',
    `${opts.inviterName} invited you to follow ${names} on Scholarmancy.`,
    ...opts.studentNames.map((n) => `  - ${n}`),
    '',
    `Accept the invitation (one-time link, expires in ${opts.expiresInDays} days):`,
    opts.inviteUrl,
    '',
    `Or sign in at ${siteUrl} and open Invites.`,
    '',
    ...(opts.textsSettingsUrl ? [...textsPromptText(opts.textsSettingsUrl), ''] : []),
    'If you did not expect this email, you can ignore it.',
  ].join('\n');
  return { subject, text, html };
}

export function renderSharingAdminGrantedEmail(opts: ISharingAdminGrantedEmail): IRenderedEmail {
  const siteUrl = trimSlash(opts.baseUrl);
  const greeting = opts.recipientName?.trim() ? `Hi ${opts.recipientName.trim()},` : 'Hi,';
  const line = `${opts.actorName} made you an admin for ${opts.studentName} on Scholarmancy`;
  const subject = line;
  const bodyHtml = `
      <p>${escapeHtml(greeting)}</p>
      <p><strong>${escapeHtml(opts.actorName)}</strong> made you an admin for <strong>${escapeHtml(opts.studentName)}</strong> on Scholarmancy.</p>
      <p>You can invite other adults, connect school sources, and change family settings for ${escapeHtml(opts.studentName)}.</p>
      <p><a href="${escapeHtml(siteUrl)}/dashboard" style="display:inline-block;padding:12px 24px;background:#4f46e5;color:#fff;border-radius:6px;text-decoration:none;font-weight:600;">Open Scholarmancy</a></p>
    `.trim();
  const html = buildBrandedEmail({ title: line, bodyHtml });
  const text = [
    greeting,
    '',
    `${line}.`,
    '',
    `You can invite other adults, connect school sources, and change family settings for ${opts.studentName}.`,
    '',
    `${siteUrl}/dashboard`,
  ].join('\n');
  return { subject, text, html };
}

export function renderSharingLeftEmail(opts: ISharingLeftEmail): IRenderedEmail {
  const siteUrl = trimSlash(opts.baseUrl);
  const line = `${opts.leaverName} no longer follows ${opts.studentName}`;
  const subject = `${line} on Scholarmancy`;
  const bodyHtml = `
      <p>${escapeHtml(line)}.</p>
      <p>They removed themself from ${escapeHtml(opts.studentName)}'s Family &amp; guardians. Their alerts and sign-in links for ${escapeHtml(opts.studentName)} stopped at once. You can invite them again any time.</p>
      <p><a href="${escapeHtml(siteUrl)}/dashboard">Open Scholarmancy</a></p>
    `.trim();
  const html = buildBrandedEmail({ title: line, bodyHtml });
  const text = [
    `${line}.`,
    '',
    `They removed themself from ${opts.studentName}'s Family & guardians. Their alerts and sign-in links for ${opts.studentName} stopped at once. You can invite them again any time.`,
    '',
    `${siteUrl}/dashboard`,
  ].join('\n');
  return { subject, text, html };
}

/**
 * Sends sharing emails through the app's email transport (SMTP in dev, the Noctusoft mail relay
 * elsewhere), so the links in the mail are the ones the server actually serves (sharing-spec D5).
 */
export class SharingInviteEmailSender implements ISharingEmailSender {
  private readonly _recorder?: MessageRecorder;

  constructor(
    private readonly _transport: IEmailTransport,
    private readonly _from: ISharingEmailFrom,
    private readonly _history?: ISharingEmailHistory
  ) {
    this._recorder = _history ? new MessageRecorder(_history.log) : undefined;
  }

  public async sendInvite(opts: ISharingInviteEmail): Promise<void> {
    const rendered = renderSharingInviteEmail(opts);
    await this._send(opts.to, rendered, {
      kind: 'invite',
      templateName: 'sharing_invite',
      ...(opts.senderUserId !== undefined ? { senderUserId: opts.senderUserId } : {}),
      studentIds: opts.studentIds ?? [],
    });
  }

  public async sendLeftNotice(opts: ISharingLeftEmail): Promise<void> {
    const rendered = renderSharingLeftEmail(opts);
    await this._send(opts.to, rendered, {
      kind: 'other',
      templateName: 'sharing_left',
      ...(opts.recipientUserId !== undefined ? { recipientUserId: opts.recipientUserId } : {}),
      studentIds: opts.studentId !== undefined ? [opts.studentId] : [],
    });
  }

  public async sendAdminGranted(opts: ISharingAdminGrantedEmail): Promise<void> {
    const rendered = renderSharingAdminGrantedEmail(opts);
    await this._send(opts.to, rendered, {
      kind: 'other',
      templateName: 'sharing_admin_granted',
      studentIds: [],
    });
  }

  private async _send(to: string, rendered: IRenderedEmail, history: IHistoryRow): Promise<void> {
    try {
      await this._transport.send({
        to,
        from: { email: this._from.fromEmail, name: this._from.fromName },
        subject: rendered.subject,
        text: rendered.text,
        html: rendered.html,
      });
    } catch (error: unknown) {
      await this._record(
        to,
        rendered,
        history,
        error instanceof Error ? error.name : 'send_failed'
      );
      throw error;
    }
    await this._record(to, rendered, history, null);
  }

  /** The email's row in the recipient's message history (best effort). */
  private async _record(
    to: string,
    rendered: IRenderedEmail,
    history: IHistoryRow,
    failureReason: string | null
  ): Promise<void> {
    if (!this._recorder) return;
    const recipientUserId = history.recipientUserId ?? (await this._accountByEmail(to));
    const at = new Date();
    const studentIds = history.studentIds.filter((id) => id !== '');
    await this._recorder.record({
      userId: recipientUserId ?? history.senderUserId ?? maskedContact(to),
      ...(recipientUserId !== undefined ? { recipientUserId } : {}),
      channel: 'email',
      type: 'notification',
      subject: rendered.subject,
      content: rendered.text,
      htmlContent: rendered.html,
      recipientEmail: to,
      ...(failureReason === null
        ? { status: 'sent' as const, sentAt: at }
        : { status: 'failed' as const, failedAt: at, failureReason }),
      triggeredBy: 'user_action',
      templateName: history.templateName,
      kind: history.kind,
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
}
