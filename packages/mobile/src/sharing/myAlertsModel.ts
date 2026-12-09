/**
 * An adult's own alert settings for one student: the contact row's (or the owner's prefs')
 * `receiveAlerts`, `alertChannels`, `alertTypes`. Used by the Family & guardians "My alerts" panel
 * and the per-student sections of Notification settings. The weekly review copy and "now" /
 * "digest" are not edited here (the weekly review switch and the website do that), so they are
 * not in the draft and never sent from it. Pure: no React, no network.
 */

import type {
  ISharingContactUpdateRequest,
  ISharingMyAlerts,
  ISharingPerson,
  SharingAlertChannel,
} from '@scholaracle/contracts';
import { ALERT_TYPE_KEYS, alertTypeToggleLabel } from '../alerts/notificationSettingsModel';
import { ALERT_CHANNELS, channelText, joinNames, toggleInList } from './common';

export interface IMyAlertsDraft {
  readonly receiveAlerts: boolean;
  readonly channels: readonly SharingAlertChannel[];
  /** null = every alert type (the server's meaning of an absent `alertTypes`). */
  readonly types: readonly string[] | null;
}

/** Channels restored by "Turn alerts back on" when the row had none (owner decision: email + push). */
export const DEFAULT_MY_CHANNELS: readonly SharingAlertChannel[] = ['email', 'push'];

export function draftFromPerson(
  person: Pick<ISharingPerson, 'receiveAlerts' | 'alertChannels' | 'alertTypes'>
): IMyAlertsDraft {
  return {
    receiveAlerts: person.receiveAlerts !== false,
    channels: person.alertChannels ?? ['email'],
    types: person.alertTypes ? [...person.alertTypes] : null,
  };
}

export function draftFromMyAlerts(alerts: ISharingMyAlerts): IMyAlertsDraft {
  return {
    receiveAlerts: alerts.receiveAlerts,
    channels: alerts.alertChannels,
    types: alerts.alertTypes ? [...alerts.alertTypes] : null,
  };
}

/** Silenced = alerts off or no channel left (sharing-spec §4.2). */
export function isSilenced(draft: IMyAlertsDraft): boolean {
  return !draft.receiveAlerts || draft.channels.length === 0;
}

/** One tap: alerts off, every channel off; the type choices are kept for later. */
export function silence(draft: IMyAlertsDraft): IMyAlertsDraft {
  return { ...draft, receiveAlerts: false, channels: [] };
}

export function unsilence(draft: IMyAlertsDraft): IMyAlertsDraft {
  return {
    ...draft,
    receiveAlerts: true,
    channels: draft.channels.length > 0 ? draft.channels : DEFAULT_MY_CHANNELS,
  };
}

export function toggleChannel(draft: IMyAlertsDraft, channel: SharingAlertChannel): IMyAlertsDraft {
  const channels = toggleInList(draft.channels, channel);
  // Turning a channel on also turns alerts on: that is what the tap meant.
  return { ...draft, channels, receiveAlerts: channels.length > 0 ? true : draft.receiveAlerts };
}

export function typeEnabled(draft: IMyAlertsDraft, key: string): boolean {
  return draft.types === null || draft.types.includes(key);
}

export function setTypeEnabled(
  draft: IMyAlertsDraft,
  key: string,
  enabled: boolean
): IMyAlertsDraft {
  const current = draft.types ?? [...ALERT_TYPE_KEYS];
  const next = enabled
    ? current.includes(key)
      ? current
      : [...current, key]
    : current.filter((k) => k !== key);
  // Every known type on again = back to "all" (so new server types are not silently excluded).
  const allOn = ALERT_TYPE_KEYS.every((k) => next.includes(k));
  return { ...draft, types: allOn ? null : next };
}

/**
 * Body for PUT /api/students/:id/contacts/:email or /owner-alert-prefs. Both routes are patches:
 * a field left out keeps what is stored. So only what this editor changes is sent, and
 * `weeklyReviewCopy` and `delivery` stay as stored. Sending them back from the draft would undo
 * a weekly review switch flipped on the same screen after the draft was loaded, or a "now" /
 * "digest" chosen on the website meanwhile. "Every type" is an explicit `alertTypes: null`: an
 * absent key would leave a previously narrowed list in place, and it could never be widened.
 */
export function buildContactPrefsUpdate(draft: IMyAlertsDraft): ISharingContactUpdateRequest {
  return {
    receiveAlerts: draft.receiveAlerts,
    alertChannels: draft.channels,
    alertTypes: draft.types,
  };
}

export function myAlertsDirty(a: IMyAlertsDraft, b: IMyAlertsDraft): boolean {
  return JSON.stringify(a) !== JSON.stringify(b);
}

/** "Silenced" · "Email and push" · "Email, push and text · 3 of 8 types". */
export function alertsSummary(draft: IMyAlertsDraft): string {
  if (isSilenced(draft)) return 'Silenced';
  const words = ALERT_CHANNELS.map((c) => c.value)
    .filter((c) => draft.channels.includes(c))
    .map((c) => channelText(c).toLowerCase());
  const channels = joinNames(words);
  const capitalized = channels.charAt(0).toUpperCase() + channels.slice(1);
  if (draft.types === null) return capitalized;
  return `${capitalized} · ${draft.types.length} of ${ALERT_TYPE_KEYS.length} types`;
}

/** Keys + labels for the type switches, contracts order. */
export function alertTypeRows(): readonly { readonly key: string; readonly label: string }[] {
  return ALERT_TYPE_KEYS.map((key) => ({ key, label: alertTypeToggleLabel(key) }));
}

export function silenceButtonLabel(draft: IMyAlertsDraft, studentName: string): string {
  return isSilenced(draft) ? `Turn alerts for ${studentName} back on` : `Silence ${studentName}`;
}
