/**
 * "How you hear about <child>" on a child's Alerts tab: one panel for the owner and for every
 * shared adult, saved through the owner's route or the person's own contact row.
 *
 * @jest-environment jsdom
 */
import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ISharingPerson } from '@scholaracle/contracts';
import { MyChildAlertsCard } from './MyChildAlertsCard';
import { sharingApi } from '@/lib/api/sharing';
import { settingsApi } from '@/lib/api/settings';

jest.mock('@/lib/api/sharing', () => ({
  sharingApi: {
    listPeople: jest.fn(),
    updatePerson: jest.fn(),
    setOwnerAlertPrefs: jest.fn(),
  },
}));
jest.mock('@/lib/api/settings', () => ({
  settingsApi: { load: jest.fn() },
}));
jest.mock('next/link', () => {
  return function MockLink({
    href,
    children,
    ...rest
  }: {
    href: string;
    children: React.ReactNode;
    [k: string]: unknown;
  }) {
    return (
      <a href={href} {...rest}>
        {children}
      </a>
    );
  };
});

const api = sharingApi as jest.Mocked<typeof sharingApi>;
const settings = settingsApi as jest.Mocked<typeof settingsApi>;

const OWNER: ISharingPerson = {
  userId: 'u-owner',
  email: 'owner@example.com',
  role: 'parent',
  status: 'accepted',
  isOwner: true,
  isAdmin: true,
  receiveAlerts: true,
  alertChannels: ['email'],
  weeklyReviewCopy: false,
};
const DANA: ISharingPerson = {
  userId: 'u-dana',
  email: 'dana@example.com',
  name: 'Dana',
  role: 'guardian',
  status: 'accepted',
  isOwner: false,
  isAdmin: false,
  smsStatus: 'none',
  alertChannels: ['email', 'push'],
  receiveAlerts: true,
};

const asOwner = { userId: 'u-owner', email: 'owner@example.com' };
const asDana = { userId: 'u-dana', email: 'dana@example.com' };

/**
 * What GET /settings returns for an account whose text switches are these. `number` gives the
 * account a number even with texts off (a number without the opt-in).
 */
function account(texts: boolean, number = texts): Awaited<ReturnType<typeof settingsApi.load>> {
  return {
    profile: {
      name: 'An Adult',
      email: 'adult@example.com',
      phone: number ? '+15125550100' : '',
      smsConsent: texts,
      oauthProviders: [],
    },
    notifications: { push: true, email: true, sms: texts },
    alerts: { gradeDrop: 5, daysBeforeDeadline: 2, lowGradeThreshold: 80 },
  };
}

async function openAs(
  access: 'owner' | 'member',
  people: readonly ISharingPerson[] = [OWNER, DANA]
): Promise<HTMLElement> {
  api.listPeople.mockResolvedValue(people);
  render(
    <MyChildAlertsCard
      studentId="s-maya"
      studentName="Maya"
      access={access}
      viewer={access === 'owner' ? asOwner : asDana}
    />
  );
  return screen.findByTestId('family-my-alerts-panel');
}

const channel = (panel: HTMLElement, name: string): HTMLElement =>
  within(panel).getByTestId(`family-alerts-channel-${name}`);

describe('MyChildAlertsCard', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    api.updatePerson.mockResolvedValue({ success: true });
    api.setOwnerAlertPrefs.mockResolvedValue({
      success: true,
      ownerAlertPrefs: { receiveAlerts: true, alertChannels: ['email'] },
    });
    settings.load.mockResolvedValue(account(true));
  });

  it('names the child and offers the three ways to hear, each explained in a sentence', async () => {
    const panel = await openAs('member');

    expect(screen.getByTestId('my-child-alerts-card')).toHaveTextContent('How you hear about Maya');
    const delivery = within(panel).getByTestId('family-alerts-delivery');
    expect(delivery).toHaveTextContent('As it happens');
    expect(delivery).toHaveTextContent(
      'Email waits for your digest, texts for your daily text summary, and no push. A request for help from Maya still comes right away.'
    );
    expect(delivery).toHaveTextContent('Use my account settings');
    expect(within(panel).getByTestId('family-alerts-delivery-account')).toBeChecked();
    const quiet = within(panel).getByTestId('family-alerts-quiet-hours');
    expect(quiet).toHaveTextContent('hold email and push too');
    expect(within(quiet).getByRole('link')).toHaveAttribute(
      'href',
      '/dashboard/settings#quiet-hours'
    );
    expect(within(panel).getByTestId('family-alerts-type-student_needs_help')).toBeChecked();
  });

  it('owner: saves every field through the owner route, the digest choice included', async () => {
    const panel = await openAs('owner');

    fireEvent.click(within(panel).getByTestId('family-alerts-delivery-digest'));
    fireEvent.click(channel(panel, 'push'));
    fireEvent.click(within(panel).getByTestId('family-alerts-weekly-review'));
    fireEvent.click(within(panel).getByTestId('family-alerts-save'));

    await waitFor(() =>
      expect(api.setOwnerAlertPrefs).toHaveBeenCalledWith('s-maya', {
        receiveAlerts: true,
        alertChannels: ['email', 'push'],
        alertTypes: null,
        weeklyReviewCopy: true,
        delivery: 'digest',
      })
    );
    expect(api.updatePerson).not.toHaveBeenCalled();
    expect(await screen.findByTestId('my-child-alerts-notice')).toHaveTextContent(
      'Saved. This is how you will hear about Maya.'
    );
  });

  it('owner: "Use my account settings" clears a stored choice', async () => {
    const panel = await openAs('owner', [{ ...OWNER, delivery: 'now' }, DANA]);
    expect(within(panel).getByTestId('family-alerts-delivery-now')).toBeChecked();

    fireEvent.click(within(panel).getByTestId('family-alerts-delivery-account'));
    fireEvent.click(within(panel).getByTestId('family-alerts-save'));

    await waitFor(() =>
      expect(api.setOwnerAlertPrefs).toHaveBeenCalledWith(
        's-maya',
        expect.objectContaining({ delivery: null })
      )
    );
  });

  it('owner: with texts off in Settings, Text cannot be ticked here and the page says why', async () => {
    settings.load.mockResolvedValue(account(false));
    const panel = await openAs('owner');

    await waitFor(() => expect(channel(panel, 'sms')).toBeDisabled());
    const note = within(panel).getByTestId('family-alerts-texts-settings');
    expect(note).toHaveTextContent(
      'Texts need your mobile number, the text opt-in and SMS turned on'
    );
    expect(within(note).getByRole('link')).toHaveAttribute('href', '/dashboard/settings#phone');
  });

  it('owner: with texts on in Settings, Text can be ticked', async () => {
    const panel = await openAs('owner');

    await waitFor(() => expect(settings.load).toHaveBeenCalled());
    expect(channel(panel, 'sms')).toBeEnabled();
    expect(within(panel).queryByTestId('family-alerts-texts-settings')).not.toBeInTheDocument();
  });

  it('owner: Silence keeps what was saved and turns every channel off, through the owner route', async () => {
    const panel = await openAs('owner', [
      { ...OWNER, delivery: 'digest', weeklyReviewCopy: true, alertTypes: ['grade_drop'] },
    ]);

    fireEvent.click(within(panel).getByTestId('family-silence'));

    await waitFor(() =>
      expect(api.setOwnerAlertPrefs).toHaveBeenCalledWith('s-maya', {
        receiveAlerts: false,
        alertChannels: [],
        alertTypes: ['grade_drop'],
        weeklyReviewCopy: true,
        delivery: 'digest',
      })
    );
    expect(await screen.findByTestId('my-child-alerts-notice')).toHaveTextContent(
      'Maya is silenced for you.'
    );
  });

  it('shared adult: saves their own row as a patch, every type sent as null', async () => {
    const panel = await openAs('member');
    expect(channel(panel, 'email')).toBeChecked();
    expect(channel(panel, 'push')).toBeChecked();
    expect(channel(panel, 'sms')).not.toBeChecked();

    fireEvent.click(channel(panel, 'push'));
    fireEvent.click(within(panel).getByTestId('family-alerts-delivery-now'));
    fireEvent.click(within(panel).getByTestId('family-alerts-save'));

    await waitFor(() =>
      expect(api.updatePerson).toHaveBeenCalledWith('s-maya', 'dana@example.com', {
        receiveAlerts: true,
        alertChannels: ['email'],
        alertTypes: null,
        weeklyReviewCopy: false,
        delivery: 'now',
      })
    );
    expect(api.setOwnerAlertPrefs).not.toHaveBeenCalled();
  });

  it('shared adult: unticking a type sends the narrowed list', async () => {
    const panel = await openAs('member');

    fireEvent.click(within(panel).getByTestId('family-alerts-type-positive'));
    fireEvent.click(within(panel).getByTestId('family-alerts-save'));

    await waitFor(() =>
      expect(api.updatePerson).toHaveBeenCalledWith(
        's-maya',
        'dana@example.com',
        expect.objectContaining({
          alertTypes: [
            'missing_assignment',
            'deadline',
            'grade_drop',
            'test',
            'workload',
            'recommendation',
            'student_needs_help',
            'term_summary',
          ],
        })
      )
    );
  });

  it('shared adult: Silence turns alerts and every channel off and says so', async () => {
    const panel = await openAs('member');

    fireEvent.click(within(panel).getByTestId('family-silence'));

    await waitFor(() =>
      expect(api.updatePerson).toHaveBeenCalledWith('s-maya', 'dana@example.com', {
        receiveAlerts: false,
        alertChannels: [],
      })
    );
    expect(await screen.findByTestId('my-child-alerts-notice')).toHaveTextContent(/silenced/i);
  });

  // A shared adult's texts follow their own account, as the owner's do.
  describe('shared adult: texts follow their own account', () => {
    it('with texts on in Settings, Text is shown as the server reads it and can be turned off', async () => {
      const panel = await openAs('member', [
        OWNER,
        { ...DANA, alertChannels: ['email', 'push', 'sms'] },
      ]);

      await waitFor(() => expect(settings.load).toHaveBeenCalled());
      expect(channel(panel, 'sms')).toBeChecked();
      expect(channel(panel, 'sms')).toBeEnabled();
      expect(within(panel).queryByTestId('family-alerts-texts-settings')).not.toBeInTheDocument();
      expect(panel).not.toHaveTextContent('opt in from the link');

      fireEvent.click(channel(panel, 'sms'));
      fireEvent.click(within(panel).getByTestId('family-alerts-save'));

      await waitFor(() =>
        expect(api.updatePerson).toHaveBeenCalledWith(
          's-maya',
          'dana@example.com',
          expect.objectContaining({ alertChannels: ['email', 'push'] })
        )
      );
    });

    it('with a number but texts off in Settings, Text cannot be ticked and the page says why', async () => {
      settings.load.mockResolvedValue(account(false, true));
      const panel = await openAs('member');

      await waitFor(() => expect(channel(panel, 'sms')).toBeDisabled());
      const note = within(panel).getByTestId('family-alerts-texts-settings');
      expect(within(note).getByRole('link')).toHaveAttribute('href', '/dashboard/settings#phone');
    });

    it('with no number in Settings and no opt-in on the row, it points to Settings', async () => {
      settings.load.mockResolvedValue(account(false));
      const panel = await openAs('member', [OWNER, { ...DANA, smsStatus: 'invited' }]);

      await waitFor(() => expect(channel(panel, 'sms')).toBeDisabled());
      expect(within(panel).getByTestId('family-alerts-texts-settings')).toBeInTheDocument();
    });

    it("with no number in Settings, an opt-in from the inviter's link still lets Text be ticked", async () => {
      settings.load.mockResolvedValue(account(false));
      const panel = await openAs('member', [OWNER, { ...DANA, smsStatus: 'opted_in' }]);

      await waitFor(() => expect(settings.load).toHaveBeenCalled());
      expect(channel(panel, 'sms')).toBeEnabled();
      expect(within(panel).queryByTestId('family-alerts-texts-settings')).not.toBeInTheDocument();
    });
  });

  it('digest with email off says push still comes, since there is no digest to wait for', async () => {
    const panel = await openAs('member', [OWNER, { ...DANA, alertChannels: ['push'] }]);

    fireEvent.click(within(panel).getByTestId('family-alerts-delivery-digest'));

    expect(within(panel).getByTestId('family-alerts-digest-push')).toHaveTextContent(
      'With email off there is no digest to wait for, so push still comes as it happens.'
    );
  });

  it('shows the panel again from what the server holds after a save', async () => {
    api.listPeople
      .mockResolvedValueOnce([OWNER, DANA])
      .mockResolvedValue([OWNER, { ...DANA, delivery: 'digest' }]);
    render(
      <MyChildAlertsCard studentId="s-maya" studentName="Maya" access="member" viewer={asDana} />
    );
    const panel = await screen.findByTestId('family-my-alerts-panel');

    fireEvent.click(within(panel).getByTestId('family-alerts-delivery-digest'));
    fireEvent.click(within(panel).getByTestId('family-alerts-save'));

    await waitFor(() => expect(api.listPeople).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByTestId('family-alerts-delivery-digest')).toBeChecked());
  });

  it('reports a failed save and keeps the panel', async () => {
    api.updatePerson.mockRejectedValue(new Error('Network down'));
    const panel = await openAs('member');

    fireEvent.click(within(panel).getByTestId('family-alerts-save'));

    expect(await screen.findByTestId('my-child-alerts-notice')).toHaveTextContent('Network down');
    expect(screen.getByTestId('family-my-alerts-panel')).toBeInTheDocument();
  });

  describe('after Silence', () => {
    it('turning alerts back on brings email and push back, as the phone app does', async () => {
      const panel = await openAs('member', [
        OWNER,
        { ...DANA, receiveAlerts: false, alertChannels: [] },
      ]);
      expect(within(panel).getByTestId('family-alerts-receive')).not.toBeChecked();
      expect(channel(panel, 'email')).not.toBeChecked();

      fireEvent.click(within(panel).getByTestId('family-alerts-receive'));

      expect(channel(panel, 'email')).toBeChecked();
      expect(channel(panel, 'push')).toBeChecked();
      expect(channel(panel, 'sms')).not.toBeChecked();
      fireEvent.click(within(panel).getByTestId('family-alerts-save'));
      await waitFor(() =>
        expect(api.updatePerson).toHaveBeenCalledWith(
          's-maya',
          'dana@example.com',
          expect.objectContaining({ receiveAlerts: true, alertChannels: ['email', 'push'] })
        )
      );
    });

    it('turning alerts back on keeps the channels that were left', async () => {
      const panel = await openAs('member', [
        OWNER,
        { ...DANA, receiveAlerts: false, alertChannels: ['sms'] },
      ]);

      fireEvent.click(within(panel).getByTestId('family-alerts-receive'));

      expect(channel(panel, 'sms')).toBeChecked();
      expect(channel(panel, 'email')).not.toBeChecked();
      expect(channel(panel, 'push')).not.toBeChecked();
    });

    it('with alerts on and no channel ticked it asks for one and saves nothing', async () => {
      const panel = await openAs('member');
      const save = within(panel).getByTestId('family-alerts-save');
      expect(within(panel).queryByTestId('family-alerts-hint')).not.toBeInTheDocument();

      fireEvent.click(channel(panel, 'email'));
      fireEvent.click(channel(panel, 'push'));

      const hint = within(panel).getByTestId('family-alerts-hint');
      expect(hint).toHaveTextContent('Pick at least one way to get alerts, or press Silence.');
      expect(save).toBeDisabled();
      expect(save.getAttribute('aria-describedby')).toBe(hint.id);
      fireEvent.click(save);
      expect(api.updatePerson).not.toHaveBeenCalled();

      fireEvent.click(channel(panel, 'email'));
      expect(within(panel).queryByTestId('family-alerts-hint')).not.toBeInTheDocument();
      expect(save).toBeEnabled();
    });

    it('with alerts off, no channel is needed: that is what off means', async () => {
      const panel = await openAs('member', [
        OWNER,
        { ...DANA, receiveAlerts: false, alertChannels: [] },
      ]);

      expect(within(panel).queryByTestId('family-alerts-hint')).not.toBeInTheDocument();
      expect(within(panel).getByTestId('family-alerts-save')).toBeEnabled();
    });
  });

  it('says so when the viewer has no row of their own', async () => {
    api.listPeople.mockResolvedValue([OWNER]);
    render(
      <MyChildAlertsCard studentId="s-maya" studentName="Maya" access="member" viewer={asDana} />
    );

    expect(await screen.findByTestId('my-child-alerts-missing')).toBeInTheDocument();
    expect(screen.queryByTestId('family-my-alerts-panel')).not.toBeInTheDocument();
  });
});
