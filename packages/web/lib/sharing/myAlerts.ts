/**
 * How one adult hears about one child, as the website edits it: the owner through
 * `PUT /api/students/:id/owner-alert-prefs`, anyone else through
 * `PUT /api/students/:id/contacts/:email` (both patches). Pure: no React, no network.
 */

import {
  AlertType,
  alertTypeLabel,
  type ISharingContactUpdateRequest,
  type ISharingOwnerAlertPrefsRequest,
  type ISharingPerson,
  type SharingAlertChannel,
  type SharingAlertDelivery,
} from '@scholaracle/contracts';

/** `now` / `digest` as stored, or `account`: nothing stored, the adult's Settings decide. */
export type DeliveryChoice = SharingAlertDelivery | 'account';

export interface IMyAlertsDraft {
  readonly receiveAlerts: boolean;
  readonly channels: readonly SharingAlertChannel[];
  /** null = every alert type, also ones added later (the server's meaning of no list). */
  readonly types: readonly string[] | null;
  readonly weeklyReviewCopy: boolean;
  readonly delivery: DeliveryChoice;
}

/** Every alert type the API knows, in the contracts' order. */
export const ALERT_TYPE_KEYS: readonly string[] = Object.values(AlertType);

export const ALERT_TYPE_ROWS: readonly { readonly value: string; readonly label: string }[] =
  ALERT_TYPE_KEYS.map((value) => ({ value, label: alertTypeLabel(value) }));

export const CHANNEL_ROWS: readonly {
  readonly value: SharingAlertChannel;
  readonly label: string;
}[] = [
  { value: 'email', label: 'Email' },
  { value: 'push', label: 'Push' },
  { value: 'sms', label: 'Text' },
];

/** What comes back when alerts are turned on and no channel was left: as the phone app does. */
export const CHANNELS_BACK_ON: readonly SharingAlertChannel[] = ['email', 'push'];

/** The three ways to hear about a child, each with the one sentence that explains it. */
export function deliveryOptions(
  studentName: string
): readonly { readonly value: DeliveryChoice; readonly label: string; readonly hint: string }[] {
  return [
    {
      value: 'now',
      label: 'As it happens',
      hint: `Each alert about ${studentName} comes as soon as it is found, outside your quiet hours.`,
    },
    {
      value: 'digest',
      label: 'In my digest',
      hint: `Email waits for your digest, texts for your daily text summary, and no push. A request for help from ${studentName} still comes right away.`,
    },
    {
      value: 'account',
      label: 'Use my account settings',
      hint: 'Your choices in Settings decide, the same as for any child you have not set here.',
    },
  ];
}

export function draftFromPerson(
  person: Pick<
    ISharingPerson,
    'receiveAlerts' | 'alertChannels' | 'alertTypes' | 'weeklyReviewCopy' | 'delivery'
  >
): IMyAlertsDraft {
  return {
    receiveAlerts: person.receiveAlerts !== false,
    channels: person.alertChannels ?? ['email'],
    types: person.alertTypes && person.alertTypes.length > 0 ? [...person.alertTypes] : null,
    weeklyReviewCopy: person.weeklyReviewCopy === true,
    delivery: person.delivery ?? 'account',
  };
}

function toggled<T>(list: readonly T[], value: T): readonly T[] {
  return list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
}

export function toggleChannel(draft: IMyAlertsDraft, channel: SharingAlertChannel): IMyAlertsDraft {
  return { ...draft, channels: toggled(draft.channels, channel) };
}

/** After Silence no channel is left: turning alerts on with none would reach nobody. */
export function turnAlerts(draft: IMyAlertsDraft, on: boolean): IMyAlertsDraft {
  return {
    ...draft,
    receiveAlerts: on,
    channels: on && draft.channels.length === 0 ? CHANNELS_BACK_ON : draft.channels,
  };
}

/** Alerts on with no way to send them is not a choice anyone means: Silence says that. */
export function needsChannel(draft: IMyAlertsDraft): boolean {
  return draft.receiveAlerts && draft.channels.length === 0;
}

export function typeChecked(draft: IMyAlertsDraft, type: string): boolean {
  return draft.types === null || draft.types.includes(type);
}

/** Every known type on again is "every type", so a type added later is not left out. */
export function toggleType(draft: IMyAlertsDraft, type: string): IMyAlertsDraft {
  const next = toggled(draft.types ?? ALERT_TYPE_KEYS, type);
  const everyType = ALERT_TYPE_KEYS.every((key) => next.includes(key));
  return { ...draft, types: everyType ? null : next };
}

/** Alerts off and every channel off; the rest stays as it was, for when they come back. */
export function silenced(draft: IMyAlertsDraft): IMyAlertsDraft {
  return { ...draft, receiveAlerts: false, channels: [] };
}

/**
 * Body for the contacts route (a patch). "Every type" and "my account decides" are sent as an
 * explicit `null`: an absent key leaves the stored value in place, so it could never be undone.
 */
export function contactPatch(draft: IMyAlertsDraft): ISharingContactUpdateRequest {
  return {
    receiveAlerts: draft.receiveAlerts,
    alertChannels: draft.channels,
    alertTypes: draft.types,
    weeklyReviewCopy: draft.weeklyReviewCopy,
    delivery: draft.delivery === 'account' ? null : draft.delivery,
  };
}

/**
 * Body for the owner's route. Every field this panel edits is sent; "every type" and "my account
 * decides" travel as `null`, as in `contactPatch`.
 */
export function ownerPrefsRequest(draft: IMyAlertsDraft): ISharingOwnerAlertPrefsRequest {
  return {
    receiveAlerts: draft.receiveAlerts,
    alertChannels: draft.channels,
    alertTypes: draft.types,
    weeklyReviewCopy: draft.weeklyReviewCopy,
    delivery: draft.delivery === 'account' ? null : draft.delivery,
  };
}
