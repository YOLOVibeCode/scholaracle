import { User } from '@scholaracle/database';
import {
  TEXTS_PROMPT_SENTENCE,
  textsPromptHtml,
  textsPromptText,
  textsPromptUrlFor,
  textsSettingsUrl,
  wantsTextsPrompt,
  type ITextsPromptUsers,
  type TextsPromptAccount,
} from './textsPrompt';

const PHONE = '+15125550100';
const SETTINGS = 'https://scholarmancy.com/dashboard/settings#phone';

function parent(fields: Partial<ConstructorParameters<typeof User>[0]> = {}): User {
  return new User({ email: 'pat@example.com', passwordHash: 'x', name: 'Pat', ...fields });
}

/** An account with texts on: a number, the opt-in and the SMS switch. */
const TEXTS_ON = (): User => parent({ phone: PHONE, smsConsent: true });

describe('the texts paragraph', () => {
  it('says what to do in one plain sentence', () => {
    expect(TEXTS_PROMPT_SENTENCE).toBe(
      "Want a short text each school day with what's missing? After you sign in, add your mobile number in Settings and turn on texts."
    );
  });

  it('links Settings to the phone section, in HTML and in plain text', () => {
    const html = textsPromptHtml(SETTINGS);
    expect(html).toBe(
      `<p>Want a short text each school day with what's missing? After you sign in, add your mobile number in <a href="${SETTINGS}">Settings</a> and turn on texts.</p>`
    );
    expect(textsPromptText(SETTINGS)).toEqual([TEXTS_PROMPT_SENTENCE, SETTINGS]);
  });

  it('escapes the link', () => {
    expect(textsPromptHtml('https://x.test/a?b=1&c="2"')).toContain(
      'href="https://x.test/a?b=1&amp;c=&quot;2&quot;"'
    );
  });

  it('builds the Settings link from the web origin, with or without a trailing slash', () => {
    expect(textsSettingsUrl('https://scholarmancy.com')).toBe(SETTINGS);
    expect(textsSettingsUrl('https://scholarmancy.com/')).toBe(SETTINGS);
  });
});

describe('wantsTextsPrompt', () => {
  it('asks a person with no account yet', () => {
    expect(wantsTextsPrompt(null)).toBe(true);
    expect(wantsTextsPrompt(undefined)).toBe(true);
  });

  it('asks an adult with no number, no opt-in, or the SMS switch off', () => {
    expect(wantsTextsPrompt(parent())).toBe(true);
    expect(wantsTextsPrompt(parent({ phone: PHONE }))).toBe(true);
    expect(wantsTextsPrompt(parent({ smsConsent: true }))).toBe(true);
    const switchedOff = TEXTS_ON();
    expect(
      wantsTextsPrompt({
        ...switchedOff,
        preferences: {
          ...switchedOff.preferences,
          notifications: { ...switchedOff.preferences.notifications, sms: false },
        },
      })
    ).toBe(true);
  });

  it('does not ask an adult whose texts are already on', () => {
    expect(wantsTextsPrompt(TEXTS_ON())).toBe(false);
  });

  it('never asks a student login', () => {
    expect(wantsTextsPrompt(parent({ role: 'student' }))).toBe(false);
  });
});

describe('textsPromptUrlFor', () => {
  function users(byId: TextsPromptAccount | null, byEmail: TextsPromptAccount | null) {
    return {
      findById: jest.fn().mockResolvedValue(byId),
      findByEmail: jest.fn().mockResolvedValue(byEmail),
    } satisfies ITextsPromptUsers;
  }

  it('reads the account by id when the recipient has one', async () => {
    const repo = users(TEXTS_ON(), null);
    await expect(
      textsPromptUrlFor(
        repo,
        { userId: 'u1', email: 'pat@example.com' },
        'https://scholarmancy.com'
      )
    ).resolves.toBeUndefined();
    expect(repo.findById).toHaveBeenCalledWith('u1');
    expect(repo.findByEmail).not.toHaveBeenCalled();
  });

  it('reads the account by address otherwise, and asks when there is none', async () => {
    const repo = users(null, null);
    await expect(
      textsPromptUrlFor(repo, { email: 'new@example.com' }, 'https://scholarmancy.com')
    ).resolves.toBe(SETTINGS);
    expect(repo.findByEmail).toHaveBeenCalledWith('new@example.com');
  });

  it('asks an account by address whose texts are not on', async () => {
    await expect(
      textsPromptUrlFor(
        users(null, parent()),
        { email: 'pat@example.com' },
        'https://scholarmancy.com'
      )
    ).resolves.toBe(SETTINGS);
  });

  it('leaves the paragraph out when the account cannot be read', async () => {
    const repo = {
      findById: jest.fn().mockRejectedValue(new Error('down')),
      findByEmail: jest.fn().mockRejectedValue(new Error('down')),
    };
    await expect(
      textsPromptUrlFor(
        repo,
        { userId: 'u1', email: 'pat@example.com' },
        'https://scholarmancy.com'
      )
    ).resolves.toBeUndefined();
  });
});
