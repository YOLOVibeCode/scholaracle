import type { IEmailEnvelope, IEmailTransport } from '@scholaracle/agents';
import {
  SharingInviteEmailSender,
  joinNames,
  renderSharingAdminGrantedEmail,
  renderSharingInviteEmail,
  renderSharingLeftEmail,
} from './SharingInviteEmailSender';
import { TEXTS_PROMPT_SENTENCE, textsPromptHtml } from '../textsPrompt';

const RAW_TOKEN = 'tok_3f9a-SECRET-base64url';
const INVITE = {
  to: 'juliana@example.com',
  recipientName: 'Juliana',
  inviterName: 'Raymond',
  studentNames: ['Amy', 'Cornelius', 'Graham'],
  inviteUrl: `https://scholarmancy.com/magic?token=${RAW_TOKEN}`,
  baseUrl: 'https://scholarmancy.com/',
  expiresInDays: 7,
};

describe('renderSharingInviteEmail', () => {
  it('names every student once, in the subject, the list and the plain text', () => {
    const { subject, html, text } = renderSharingInviteEmail(INVITE);
    expect(subject).toBe('Raymond invited you to follow Amy, Cornelius and Graham on Scholarmancy');
    for (const name of INVITE.studentNames) {
      expect(html).toContain(`<li>${name}</li>`);
      expect(text).toContain(`  - ${name}`);
    }
  });

  it('has one accept button to /magic?token= and the sign-in fallback line', () => {
    const { html, text } = renderSharingInviteEmail(INVITE);
    expect(html.match(/\/magic\?token=/g)).toHaveLength(1);
    expect(html).toContain(`href="https://scholarmancy.com/magic?token=${RAW_TOKEN}"`);
    expect(html).toContain('Accept invitation');
    expect(html).toContain('sign in at <a href="https://scholarmancy.com">');
    expect(html).toContain('and open Invites');
    expect(text).toContain(INVITE.inviteUrl);
    expect(text).toContain('Or sign in at https://scholarmancy.com and open Invites.');
    // The dead S0 links are gone.
    expect(html).not.toContain('/register?invite=');
    expect(html).not.toContain('/dashboard/invites');
  });

  it('escapes names so an inviter or student cannot inject HTML', () => {
    const { html } = renderSharingInviteEmail({
      ...INVITE,
      inviterName: '<script>alert(1)</script>',
      studentNames: ['Amy "A" <b>'],
    });
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('<li>Amy &quot;A&quot; &lt;b&gt;</li>');
  });

  it('contains nothing but the one-time token: no ids, hashes or passwords', () => {
    const { html, text } = renderSharingInviteEmail(INVITE);
    for (const body of [html, text]) {
      expect(body).not.toMatch(/inviteGroupId|passwordHash|tokenHash|sha256/i);
      expect(body).not.toMatch(/[0-9a-f]{24}/); // no Mongo ids leak into the mail
    }
  });

  it('joinNames reads naturally for one, two and many', () => {
    expect(joinNames(['Amy'])).toBe('Amy');
    expect(joinNames(['Amy', 'Cornelius'])).toBe('Amy and Cornelius');
    expect(joinNames(['Amy', 'Cornelius', 'Graham'])).toBe('Amy, Cornelius and Graham');
    expect(joinNames([])).toBe('a student');
  });
});

describe('renderSharingInviteEmail: the texts paragraph', () => {
  const INVITEE = {
    to: 'sam@example.com',
    recipientName: 'Sam',
    inviterName: 'Pat Example',
    studentNames: ['Casey', 'Riley'],
    inviteUrl: `https://scholarmancy.com/magic?token=${RAW_TOKEN}`,
    baseUrl: 'https://scholarmancy.com',
    expiresInDays: 7,
  };
  const SETTINGS = 'https://scholarmancy.com/dashboard/settings#phone';

  it('asks an invitee without texts on to add a number, linking to Settings at the phone', () => {
    const { html, text } = renderSharingInviteEmail({ ...INVITEE, textsSettingsUrl: SETTINGS });
    expect(html).toContain(textsPromptHtml(SETTINGS));
    expect(text).toContain(`${TEXTS_PROMPT_SENTENCE}\n${SETTINGS}\n`);
    // One accept button still, and no app-store promises.
    expect(html.match(/Accept invitation/g)).toHaveLength(1);
    expect(html).not.toMatch(/App Store|Google Play|apps\.apple|play\.google/i);
    expect(html.indexOf('turn on texts')).toBeLessThan(html.indexOf('you can ignore it'));
    expect(text.indexOf('turn on texts')).toBeLessThan(text.indexOf('you can ignore it'));
  });

  it('says nothing about texts when they are already on (no link given)', () => {
    const { html, text } = renderSharingInviteEmail(INVITEE);
    expect(html).not.toMatch(/text each school day|mobile number|settings#phone/);
    expect(text).not.toMatch(/text each school day|mobile number|settings#phone/);
  });
});

describe('renderSharingLeftEmail', () => {
  it('tells the owner who stopped following whom', () => {
    const { subject, text, html } = renderSharingLeftEmail({
      to: 'owner@example.com',
      leaverName: 'Jeanette',
      studentName: 'Graham',
      baseUrl: 'https://scholarmancy.com',
    });
    expect(subject).toBe('Jeanette no longer follows Graham on Scholarmancy');
    expect(text).toContain('Jeanette no longer follows Graham.');
    expect(html).toContain('href="https://scholarmancy.com/dashboard"');
  });
});

describe('renderSharingAdminGrantedEmail', () => {
  it('tells the adult who made them admin and for which child', () => {
    const { subject, text, html } = renderSharingAdminGrantedEmail({
      to: 'juliana@example.com',
      recipientName: 'Juliana',
      actorName: 'Raymond',
      studentName: 'Amy',
      baseUrl: 'https://scholarmancy.com/',
    });
    expect(subject).toBe('Raymond made you an admin for Amy on Scholarmancy');
    expect(text).toContain('Hi Juliana,');
    expect(text).toContain('Raymond made you an admin for Amy on Scholarmancy.');
    expect(text).toContain('https://scholarmancy.com/dashboard');
    expect(html).toContain('href="https://scholarmancy.com/dashboard"');
    expect(html).not.toMatch(/[0-9a-f]{24}/);
  });

  it('escapes names so they cannot inject HTML', () => {
    const { html } = renderSharingAdminGrantedEmail({
      to: 'juliana@example.com',
      actorName: '<script>alert(1)</script>',
      studentName: 'Amy "A" <b>',
      baseUrl: 'https://scholarmancy.com',
    });
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('Amy &quot;A&quot; &lt;b&gt;');
  });
});

describe('SharingInviteEmailSender', () => {
  function captureTransport(): IEmailTransport & { sent: IEmailEnvelope[] } {
    const sent: IEmailEnvelope[] = [];
    return {
      sent,
      async send(envelope) {
        sent.push(envelope);
        return { messageId: 'm-1' };
      },
    };
  }

  it('sends one email per invitation through the app transport, from the configured sender', async () => {
    const transport = captureTransport();
    const sender = new SharingInviteEmailSender(transport, {
      fromEmail: 'noreply@scholarmancy.com',
      fromName: 'Scholarmancy',
    });

    await sender.sendInvite(INVITE);

    expect(transport.sent).toHaveLength(1);
    const mail = transport.sent[0]!;
    expect(mail.to).toBe('juliana@example.com');
    expect(mail.from).toEqual({ email: 'noreply@scholarmancy.com', name: 'Scholarmancy' });
    expect(mail.subject).toContain('Amy, Cornelius and Graham');
    expect(mail.html).toContain('/magic?token=');
  });

  it('sends the owner notice through the same transport', async () => {
    const transport = captureTransport();
    const sender = new SharingInviteEmailSender(transport, {
      fromEmail: 'noreply@scholarmancy.com',
      fromName: 'Scholarmancy',
    });

    await sender.sendLeftNotice({
      to: 'owner@example.com',
      leaverName: 'Rupert',
      studentName: 'Amy',
      baseUrl: 'https://scholarmancy.com',
    });

    expect(transport.sent.map((m) => m.subject)).toEqual([
      'Rupert no longer follows Amy on Scholarmancy',
    ]);
  });

  it('sends the admin-granted notice through the same transport', async () => {
    const transport = captureTransport();
    const sender = new SharingInviteEmailSender(transport, {
      fromEmail: 'noreply@scholarmancy.com',
      fromName: 'Scholarmancy',
    });

    await sender.sendAdminGranted({
      to: 'juliana@example.com',
      recipientName: 'Juliana',
      actorName: 'Raymond',
      studentName: 'Amy',
      baseUrl: 'https://scholarmancy.com',
    });

    expect(transport.sent).toHaveLength(1);
    expect(transport.sent[0]!.to).toBe('juliana@example.com');
    expect(transport.sent[0]!.subject).toBe('Raymond made you an admin for Amy on Scholarmancy');
  });
});

describe('SharingInviteEmailSender: the history of what it sent', () => {
  const OWNER = '5f0000000000000000000001';
  const INVITEE = '5f0000000000000000000002';
  const CHILD = '5f00000000000000000000c1';
  const from = { fromEmail: 'hello@scholarmancy.test', fromName: 'Scholarmancy' };
  const invite = {
    to: 'sky.quill@example.com',
    inviterName: 'Robin',
    studentNames: ['Pip'],
    inviteUrl: 'https://scholarmancy.test/magic?token=t',
    baseUrl: 'https://scholarmancy.test',
    expiresInDays: 7,
    studentIds: [CHILD],
    senderUserId: OWNER,
  };

  it("keeps an invitation in the invitee's history when they have an account", async () => {
    const create = jest.fn().mockResolvedValue({});
    const sender = new SharingInviteEmailSender(
      { send: jest.fn().mockResolvedValue({ messageId: 'm' }) } as unknown as IEmailTransport,
      from,
      { log: { create }, findUserIdByEmail: async () => INVITEE }
    );

    await sender.sendInvite(invite);

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: INVITEE,
        recipientUserId: INVITEE,
        kind: 'invite',
        studentIds: [CHILD],
        status: 'sent',
        recipientEmail: 'sky.quill@example.com',
      })
    );
  });

  it('keeps it under the inviter, for nobody’s messages, when the invitee has no account', async () => {
    const create = jest.fn().mockResolvedValue({});
    const sender = new SharingInviteEmailSender(
      { send: jest.fn().mockResolvedValue({ messageId: 'm' }) } as unknown as IEmailTransport,
      from,
      { log: { create }, findUserIdByEmail: async () => undefined }
    );

    await sender.sendInvite(invite);

    const row = create.mock.calls[0]![0] as Record<string, unknown>;
    expect(row['userId']).toBe(OWNER);
    expect(row['recipientUserId']).toBeUndefined();
  });

  it("keeps the owner's notice that an adult left in the owner's history, even when it failed", async () => {
    const create = jest.fn().mockResolvedValue({});
    const failure = new Error('relay down');
    const sender = new SharingInviteEmailSender(
      { send: jest.fn().mockRejectedValue(failure) } as unknown as IEmailTransport,
      from,
      { log: { create } }
    );

    await expect(
      sender.sendLeftNotice({
        to: 'robin@example.com',
        leaverName: 'Sky',
        studentName: 'Pip',
        baseUrl: 'https://scholarmancy.test',
        recipientUserId: OWNER,
        studentId: CHILD,
      })
    ).rejects.toBe(failure);

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        recipientUserId: OWNER,
        studentIds: [CHILD],
        kind: 'other',
        status: 'failed',
        failureReason: 'Error',
      })
    );
  });
});
