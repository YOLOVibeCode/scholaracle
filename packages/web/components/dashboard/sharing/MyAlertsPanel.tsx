'use client';

import { useState } from 'react';
import Link from 'next/link';
import { TEXTS_SETTINGS_PATH, type ISharingPerson } from '@scholaracle/contracts';
import { BellOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import {
  ALERT_TYPE_ROWS,
  CHANNEL_ROWS,
  deliveryOptions,
  draftFromPerson,
  needsChannel,
  toggleChannel,
  toggleType,
  turnAlerts,
  typeChecked,
  type IMyAlertsDraft,
} from '@/lib/sharing/myAlerts';

/** What the signed-in adult's own account says about texts (Settings). */
export interface IAccountTextsView {
  /** A number, the opt-in and the SMS switch: texts go out (the API's accountTextsOn). */
  readonly on: boolean;
  /** The account has a mobile number. */
  readonly hasNumber: boolean;
}

/**
 * Whether Text cannot be ticked for this child because of the person's own account. Texts
 * follow the account, for the owner and every other adult alike; an adult whose account has no
 * number but who opted in from the inviter's link (on the row's number) still gets them there.
 */
export function textsBlockedByAccount(
  person: Pick<ISharingPerson, 'isOwner' | 'smsStatus'>,
  account: IAccountTextsView | undefined
): boolean {
  if (account === undefined || account.on) return false;
  if (person.isOwner || account.hasNumber) return true;
  return person.smsStatus !== 'opted_in';
}

export interface MyAlertsPanelProps {
  readonly studentName: string;
  /** The signed-in adult's own row from GET /students/:id/contacts (the owner row included). */
  readonly person: ISharingPerson;
  /**
   * What the signed-in adult's own account says about texts (a number, the opt-in and the SMS
   * switch in Settings). Their texts follow it; undefined while that is not known.
   */
  readonly accountTexts?: IAccountTextsView;
  readonly saving: boolean;
  readonly onSave: (draft: IMyAlertsDraft) => void;
  readonly onSilence: () => void;
}

const SECTION_LEGEND = 'text-xs font-medium uppercase tracking-wide text-muted-foreground';

/**
 * How the signed-in adult hears about one child: alerts on or off, the channels, now or in the
 * digest, which alert types, and a copy of the weekly review. One panel for the owner and for
 * every shared adult; the caller decides which route saves it.
 */
export function MyAlertsPanel({
  studentName,
  person,
  accountTexts,
  saving,
  onSave,
  onSilence,
}: MyAlertsPanelProps) {
  const [draft, setDraft] = useState<IMyAlertsDraft>(() => draftFromPerson(person));
  const off = saving || !draft.receiveAlerts;
  const missingChannel = needsChannel(draft);
  // Texts follow the person's own account: with texts off there, ticking Text here does nothing.
  const textsBlocked = textsBlockedByAccount(person, accountTexts);
  const delivery = deliveryOptions(studentName);

  return (
    <div className="space-y-5" data-testid="family-my-alerts-panel">
      <label className="flex items-center gap-3 text-sm font-medium">
        <Switch
          checked={draft.receiveAlerts}
          onCheckedChange={(on) => setDraft((d) => turnAlerts(d, on))}
          disabled={saving}
          data-testid="family-alerts-receive"
        />
        Send me alerts about {studentName}
      </label>

      <fieldset className="space-y-2">
        <legend className={SECTION_LEGEND}>How</legend>
        <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
          {CHANNEL_ROWS.map((c) => (
            <label key={c.value} className="flex items-center gap-2">
              <input
                type="checkbox"
                className="h-4 w-4"
                checked={draft.channels.includes(c.value)}
                onChange={() => setDraft((d) => toggleChannel(d, c.value))}
                disabled={off || (c.value === 'sms' && textsBlocked)}
                data-testid={`family-alerts-channel-${c.value}`}
              />
              {c.label}
            </label>
          ))}
        </div>
        {textsBlocked && (
          <p className="text-xs text-muted-foreground" data-testid="family-alerts-texts-settings">
            Texts need your mobile number, the text opt-in and SMS turned on in{' '}
            <Link href={TEXTS_SETTINGS_PATH} className="underline">
              Settings
            </Link>
            .
          </p>
        )}
        {draft.channels.includes('push') && (
          <p className="text-xs text-muted-foreground">
            Push goes to the Scholarmancy app on your phone.
          </p>
        )}
        {missingChannel && (
          <p
            id="family-alerts-hint"
            data-testid="family-alerts-hint"
            className="text-xs text-amber-700 dark:text-amber-400"
          >
            Pick at least one way to get alerts, or press Silence.
          </p>
        )}
      </fieldset>

      <fieldset className="space-y-2" data-testid="family-alerts-delivery">
        <legend className={SECTION_LEGEND}>When</legend>
        <div className="space-y-2">
          {delivery.map((option) => (
            <label
              key={option.value}
              className={`flex items-start gap-3 rounded-md border p-3 text-sm ${
                draft.delivery === option.value ? 'border-primary/50 bg-primary/5' : ''
              }`}
            >
              <input
                type="radio"
                name={`delivery-${person.email ?? person.userId ?? 'me'}`}
                className="mt-0.5 h-4 w-4 shrink-0"
                value={option.value}
                checked={draft.delivery === option.value}
                onChange={() => setDraft((d) => ({ ...d, delivery: option.value }))}
                disabled={off}
                data-testid={`family-alerts-delivery-${option.value}`}
              />
              <span className="min-w-0 space-y-0.5">
                <span className="block font-medium">{option.label}</span>
                <span className="block text-xs text-muted-foreground">{option.hint}</span>
              </span>
            </label>
          ))}
        </div>
        {draft.delivery === 'digest' &&
          draft.receiveAlerts &&
          !draft.channels.includes('email') &&
          draft.channels.includes('push') && (
            <p className="text-xs text-muted-foreground" data-testid="family-alerts-digest-push">
              With email off there is no digest to wait for, so push still comes as it happens.
            </p>
          )}
        <p className="text-xs text-muted-foreground" data-testid="family-alerts-quiet-hours">
          Your quiet hours now hold email and push too, not only texts (except when {studentName}{' '}
          asks for help). Set them in{' '}
          <Link href="/dashboard/settings#quiet-hours" className="underline">
            Settings › Quiet hours
          </Link>
          .
        </p>
      </fieldset>

      <fieldset className="space-y-2">
        <legend className={SECTION_LEGEND}>About what</legend>
        <div className="grid gap-1 text-sm sm:grid-cols-2">
          {ALERT_TYPE_ROWS.map((o) => (
            <label key={o.value} className="flex items-center gap-2">
              <input
                type="checkbox"
                className="h-4 w-4"
                checked={typeChecked(draft, o.value)}
                onChange={() => setDraft((d) => toggleType(d, o.value))}
                disabled={off}
                data-testid={`family-alerts-type-${o.value}`}
              />
              {o.label}
            </label>
          ))}
        </div>
      </fieldset>

      <label className="flex items-start gap-3 text-sm">
        <input
          type="checkbox"
          className="mt-0.5 h-4 w-4 shrink-0"
          checked={draft.weeklyReviewCopy}
          onChange={(e) => {
            const on = e.target.checked;
            setDraft((d) => ({ ...d, weeklyReviewCopy: on }));
          }}
          disabled={saving}
          data-testid="family-alerts-weekly-review"
        />
        <span className="min-w-0 space-y-0.5">
          <span className="block font-medium">
            Send me a copy of {studentName}&apos;s weekly review
          </span>
          <span className="block text-xs text-muted-foreground">
            {studentName} gets their own review on Sunday evening. Your copy comes the ways ticked
            above.
          </span>
        </span>
      </label>

      <div className="flex flex-wrap justify-between gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onSilence}
          disabled={saving}
          data-testid="family-silence"
        >
          <BellOff className="h-4 w-4" />
          Silence
        </Button>
        <Button
          type="button"
          size="sm"
          onClick={() => onSave(draft)}
          disabled={saving || missingChannel}
          aria-describedby={missingChannel ? 'family-alerts-hint' : undefined}
          data-testid="family-alerts-save"
        >
          {saving ? 'Saving…' : 'Save'}
        </Button>
      </div>
    </div>
  );
}
