import { randomBytes } from 'node:crypto';
import {
  ensureBrandSmsBody,
  isGsm7,
  SmsNotSentError,
  type GuardedSmsSender,
  type SmsFailureKind,
} from '@scholaracle/agents';
import { AppError, SENT_SIGN_IN_LINK_LIFETIME_HOURS } from '@scholaracle/contracts';
import { MagicLinkSender } from './MagicLinkSender';
import { SENT_MAGIC_TTL_MS } from './MagicLoginLink';
import { TEXTS_PROMPT_SENTENCE, textsPromptHtml } from '../textsPrompt';

describe('the lifetime a sent link states', () => {
  const HOUR_MS = 60 * 60 * 1000;
  const loginUrl = 'https://scholarmancy.com/magic?token=abc';

  it('is the lifetime the link is minted with, in the email text and html', async () => {
    const send = jest.fn().mockResolvedValue(undefined);
    const sender = new MagicLinkSender(
      { send } as never,
      { fromEmail: 'noreply@scholarmancy.com', fromName: 'Scholarmancy' },
      null
    );
    await sender.sendEmail({ to: 'casey@example.com', loginUrl, recipientName: 'Casey' });
    const mail = send.mock.calls[0]![0] as { text: string; html: string };
    const stated = `expires in ${SENT_SIGN_IN_LINK_LIFETIME_HOURS} hours`;
    expect(SENT_MAGIC_TTL_MS).toBe(SENT_SIGN_IN_LINK_LIFETIME_HOURS * HOUR_MS);
    expect(mail.text).toContain(stated);
    expect(mail.html).toContain(stated);
  });

  it('is the lifetime the link is minted with, in the text message', async () => {
    const sendTransactional = jest.fn().mockResolvedValue({ messageId: 'SM1' });
    const sender = new MagicLinkSender(
      { send: jest.fn() } as never,
      { fromEmail: 'noreply@scholarmancy.com', fromName: 'Scholarmancy' },
      { sendTransactional } as unknown as GuardedSmsSender
    );
    await sender.sendSms({ to: '+15125550100', loginUrl });
    expect(sendTransactional.mock.calls[0]![1]).toContain(
      `expires in ${SENT_SIGN_IN_LINK_LIFETIME_HOURS}h`
    );
  });
});

describe('MagicLinkSender.sendSms', () => {
  it.each(['https://scholarmancy.com', 'https://web-uat.scholarmancy.com'])(
    'keeps brand, link and STOP in one GSM-7 segment (%s)',
    async (origin) => {
      const sendTransactional = jest.fn().mockResolvedValue({ messageId: 'SM1' });
      const sender = new MagicLinkSender(
        { send: jest.fn() } as never,
        { fromEmail: 'noreply@scholarmancy.com', fromName: 'Scholarmancy' },
        { sendTransactional } as unknown as GuardedSmsSender
      );
      const loginUrl = `${origin}/magic?token=${randomBytes(32).toString('base64url')}`;
      await sender.sendSms({ to: '+15125550100', loginUrl });
      const sent = ensureBrandSmsBody(sendTransactional.mock.calls[0]![1] as string);
      expect(sent).toContain(loginUrl);
      expect(sent.length).toBeLessThanOrEqual(160);
      expect(isGsm7(sent)).toBe(true);
    }
  );

  describe('a link that could not be texted', () => {
    const PHONE = '+15125550100';
    const loginUrl = 'https://scholarmancy.com/magic?token=abc';

    const senderThatFails = (failure: unknown): MagicLinkSender =>
      new MagicLinkSender(
        { send: jest.fn() } as never,
        { fromEmail: 'noreply@scholarmancy.com', fromName: 'Scholarmancy' },
        { sendTransactional: jest.fn().mockRejectedValue(failure) } as unknown as GuardedSmsSender
      );

    const failureOf = async (sending: Promise<void>): Promise<unknown> => {
      try {
        await sending;
      } catch (error: unknown) {
        return error;
      }
      throw new Error('the link was texted');
    };

    const cases: readonly [string, SmsFailureKind, number, string][] = [
      ['no_consent', 'recipient', 409, 'has not turned on texts from Scholarmancy'],
      ['opted_out', 'recipient', 409, 'has opted out of texts from Scholarmancy'],
      ['invalid_phone', 'recipient', 400, 'is not a number we can text'],
      ['relay_21614', 'recipient', 400, 'is not a number we can text'],
      ['rate_limited', 'rate_limited', 429, 'Too many texts to that number'],
      ['relay_scope_forbidden', 'refused', 503, 'could not be texted'],
      ['relay_unreachable', 'unavailable', 503, 'could not be texted'],
    ];

    it.each(cases)(
      'says why in words the person can act on (%s)',
      async (reason, kind, status, words) => {
        const sender = senderThatFails(new SmsNotSentError(reason, kind));

        const error = await failureOf(sender.sendSms({ to: PHONE, loginUrl }));

        expect(error).toBeInstanceOf(AppError);
        const answer = error as AppError;
        expect(answer.status).toBe(status);
        // Operational: the sentence reaches the person in production too.
        expect(answer.isOperational).toBe(true);
        expect(answer.message).toContain(words);
        expect(answer.message).not.toContain('5125550100');
        expect(answer.message).not.toContain(reason);
      }
    );

    it('says texts are not available when the server has no text service', async () => {
      const sender = new MagicLinkSender(
        { send: jest.fn() } as never,
        { fromEmail: 'noreply@scholarmancy.com', fromName: 'Scholarmancy' },
        null
      );

      const error = await failureOf(sender.sendSms({ to: PHONE, loginUrl }));

      expect(error).toBeInstanceOf(AppError);
      expect(error).toMatchObject({
        status: 503,
        isOperational: true,
        message: 'Texts are not available right now. Send the link by email instead.',
      });
    });

    it('lets an error it does not know through as it is', async () => {
      const broken = new Error('database went away');
      const sender = senderThatFails(broken);

      await expect(sender.sendSms({ to: PHONE, loginUrl })).rejects.toBe(broken);
    });
  });
});

describe('MagicLinkSender: the history of the links it sent', () => {
  const OWNER = '5f0000000000000000000001';
  const ACCOUNT = '5f0000000000000000000002';
  const CHILD = '5f00000000000000000000c1';
  const from = { fromEmail: 'noreply@scholarmancy.test', fromName: 'Scholarmancy' };
  const loginUrl = 'https://scholarmancy.test/magic?token=abc';

  it('keeps an emailed link for the account with that address, as a sign-in link about the child', async () => {
    const create = jest.fn().mockResolvedValue({});
    const sender = new MagicLinkSender({ send: jest.fn() } as never, from, null, {
      log: { create },
      findUserIdByEmail: async (email) => (email === 'robin@example.com' ? ACCOUNT : undefined),
    });

    await sender.sendEmail({
      to: 'Robin@Example.com',
      loginUrl,
      senderUserId: OWNER,
      studentIds: [CHILD],
    });

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: ACCOUNT,
        recipientUserId: ACCOUNT,
        kind: 'sign_in',
        studentIds: [CHILD],
        status: 'sent',
        templateName: 'magic_link',
      })
    );
  });

  it('keeps a link to an address with no account under whoever sent it, for nobody', async () => {
    const create = jest.fn().mockResolvedValue({});
    const sender = new MagicLinkSender({ send: jest.fn() } as never, from, null, {
      log: { create },
      findUserIdByEmail: async () => undefined,
    });

    await sender.sendEmail({ to: 'pip@example.com', loginUrl, senderUserId: OWNER });

    const row = create.mock.calls[0]![0] as Record<string, unknown>;
    expect(row['userId']).toBe(OWNER);
    expect(row['recipientUserId']).toBeUndefined();
  });

  it('hands a texted link to the gate with the account, the children and the kind', async () => {
    const sendTransactional = jest.fn().mockResolvedValue({ messageId: 'SM1' });
    const sender = new MagicLinkSender({ send: jest.fn() } as never, from, {
      sendTransactional,
    } as unknown as GuardedSmsSender);

    await sender.sendSms({
      to: '+15125550100',
      loginUrl,
      recipientUserId: ACCOUNT,
      senderUserId: OWNER,
      studentIds: [CHILD],
    });

    expect(sendTransactional.mock.calls[0]![2]).toMatchObject({
      userId: ACCOUNT,
      recipientUserId: ACCOUNT,
      studentIds: [CHILD],
      kind: 'sign_in',
    });
  });
});

describe('MagicLinkSender.sendEmail: the texts paragraph', () => {
  const from = { fromEmail: 'noreply@scholarmancy.test', fromName: 'Scholarmancy' };
  const loginUrl = 'https://scholarmancy.test/magic?token=abc';
  const settingsUrl = 'https://scholarmancy.test/dashboard/settings#phone';

  async function emailed(textsSettingsUrl?: string): Promise<{ text: string; html: string }> {
    const send = jest.fn().mockResolvedValue(undefined);
    const sender = new MagicLinkSender({ send } as never, from, null);
    await sender.sendEmail({
      to: 'casey@example.com',
      loginUrl,
      recipientName: 'Casey',
      ...(textsSettingsUrl !== undefined ? { textsSettingsUrl } : {}),
    });
    return send.mock.calls[0]![0] as { text: string; html: string };
  }

  it('asks an adult whose texts are not on to add a number, linking to Settings at the phone', async () => {
    const mail = await emailed(settingsUrl);
    expect(mail.text).toContain(TEXTS_PROMPT_SENTENCE);
    expect(mail.text).toContain(`${TEXTS_PROMPT_SENTENCE}\n${settingsUrl}\n`);
    expect(mail.html).toContain(textsPromptHtml(settingsUrl));
    expect(mail.html).toContain(`in <a href="${settingsUrl}">Settings</a> and turn on texts.`);
    // Still one sign-in button, and the paragraph sits before the "ignore it" line.
    expect(mail.html.match(/Sign in to /g)).toHaveLength(1);
    expect(mail.html.indexOf('turn on texts')).toBeLessThan(mail.html.indexOf('you can ignore it'));
  });

  it('says nothing about texts when they are already on (no link given)', async () => {
    const mail = await emailed();
    expect(mail.text).not.toMatch(/text each school day|mobile number|Settings/);
    expect(mail.html).not.toMatch(/text each school day|mobile number|settings#phone/);
    expect(mail.text).toBe(
      [
        'Hi Casey,',
        '',
        'You have been sent a one-time sign-in link for Scholarmancy.',
        `Click the link below to log in (expires in ${SENT_SIGN_IN_LINK_LIFETIME_HOURS} hours):`,
        '',
        loginUrl,
        '',
        'If you did not expect this email, you can ignore it.',
      ].join('\n')
    );
  });
});
