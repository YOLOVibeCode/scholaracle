'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Save, Monitor, Link2, Unlink, Inbox, XCircle, Pencil, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { settingsApi, type IUserSettingsResponse, type IDigestSlotApi } from '@/lib/api/settings';
import { consentsApi } from '@/lib/api/consents';
import {
  SERVER_AI_CONSENT_LABEL,
  TEXTS_SETTINGS_ANCHOR,
  TEXT_SUMMARY_DEFAULT_TIME,
  isClockTime,
} from '@scholaracle/contracts';
import { EditDigestSlotDialog } from '@/components/settings/EditDigestSlotDialog';
import { StudentLoginsSection } from '@/components/settings/StudentLoginsSection';
import { SmsOptInCheckbox } from '@/components/legal/SmsOptInCheckbox';
import { smsSwitchAfterOptIn, textAlertsNote } from '@/lib/settings/textAlerts';
import { FormErrorAlert } from '@/components/common';

type Frequency = 'minimal' | 'balanced' | 'proactive';

/**
 * The account-wide "hold for my digest" choice, as the notification service reads it: texts all
 * wait for the daily text summary; which emails wait depends on this (`frequency`).
 */
const FREQUENCY_CHOICES: readonly { readonly value: Frequency; readonly label: string; readonly hint: string }[] = [
  {
    value: 'minimal',
    label: 'All of them',
    hint: 'Every alert email waits for your digest, urgent ones too.',
  },
  {
    value: 'balanced',
    label: 'All but urgent and good news',
    hint: 'Urgent alerts and good news are emailed at once; the rest wait for your digest.',
  },
  {
    value: 'proactive',
    label: 'None',
    hint: 'Every alert is emailed at once. Only texts wait for the summary.',
  },
];

export default function SettingsPage() {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [smsConsent, setSmsConsent] = useState(false);

  const [serverAiEnabled, setServerAiEnabled] = useState(false);
  const [smsNotifications, setSmsNotifications] = useState(false);
  const [textSummaryTime, setTextSummaryTime] = useState(TEXT_SUMMARY_DEFAULT_TIME);

  const [quietHoursEnabled, setQuietHoursEnabled] = useState(true);
  const [quietHoursStart, setQuietHoursStart] = useState('22:00');
  const [quietHoursEnd, setQuietHoursEnd] = useState('07:00');
  const [quietHoursCriticalOverride, setQuietHoursCriticalOverride] = useState(true);

  const [dailyDigestEnabled, setDailyDigestEnabled] = useState(true);
  // Not shown: no server code reads it. Sent back as loaded, because `daily` is saved whole.
  const [dailyDigestTime, setDailyDigestTime] = useState('07:00');
  const [weekdaySlots, setWeekdaySlots] = useState<IDigestSlotApi[]>([]);
  const [weekendSlots, setWeekendSlots] = useState<IDigestSlotApi[]>([]);
  const [schoolDays, setSchoolDays] = useState<string[]>(['mon', 'tue', 'wed', 'thu', 'fri']);
  const [holidayMode, setHolidayMode] = useState<'normal' | 'pause' | 'reduced'>('normal');
  const [digestTab, setDigestTab] = useState<'weekday' | 'weekend'>('weekday');
  const [editSlot, setEditSlot] = useState<{ group: 'weekday' | 'weekend'; index: number } | null>(null);
  const [autoSend, setAutoSend] = useState(true);
  const [digestRecipients, setDigestRecipients] = useState<'everybody' | 'nobody' | 'specific'>('everybody');
  const [specificRecipients, setSpecificRecipients] = useState<string[]>([]);
  const [snoozeUntil, setSnoozeUntil] = useState<string | null>(null);
  const [snoozeInput, setSnoozeInput] = useState('');

  const [timezone, setTimezone] = useState(Intl.DateTimeFormat().resolvedOptions().timeZone);
  const [glanceEnabled, setGlanceEnabled] = useState(true);
  const [glanceTime, setGlanceTime] = useState('07:00');

  const [frequency, setFrequency] = useState<Frequency>('balanced');

  const [daysBeforeDeadline, setDaysBeforeDeadline] = useState(2);

  const [oauthProviders, setOauthProviders] = useState<string[]>([]);
  const [unlinkingProvider, setUnlinkingProvider] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [isLoaded, setIsLoaded] = useState(false);
  // This page saves everything it shows. When the load failed it shows the defaults, not what
  // the person saved, and a save would write them over the real settings: the number removed,
  // the text consent withdrawn, the AI consent turned off. So such a page cannot be saved.
  const [loadFailed, setLoadFailed] = useState(false);
  const [isRetrying, setIsRetrying] = useState(false);

  const loadSettings = useCallback(async (): Promise<void> => {
      try {
        const [s, consents] = await Promise.all([
          settingsApi.load() as Promise<IUserSettingsResponse>,
          consentsApi.get(),
        ]);
        setServerAiEnabled(consents.serverAi);
        if (s.profile) {
          setName(s.profile.name ?? '');
          setEmail(s.profile.email ?? '');
          setPhone(s.profile.phone ?? '');
          setSmsConsent(s.profile.smsConsent ?? false);
          setOauthProviders([...(s.profile.oauthProviders ?? [])]);
        }
        setSmsNotifications(s.notifications.sms);
        setTextSummaryTime(
          isClockTime(s.notifications.textSummaryTime)
            ? s.notifications.textSummaryTime
            : TEXT_SUMMARY_DEFAULT_TIME
        );
        setQuietHoursEnabled(s.notifications.quietHours?.enabled ?? true);
        setQuietHoursStart(s.notifications.quietHours?.start ?? '22:00');
        setQuietHoursEnd(s.notifications.quietHours?.end ?? '07:00');
        setQuietHoursCriticalOverride(s.notifications.quietHours?.criticalOverride ?? true);
        setDailyDigestEnabled(s.notifications.digestSchedule?.daily?.enabled ?? true);
        setDailyDigestTime(s.notifications.digestSchedule?.daily?.time ?? '07:00');
        const defaultWeekday = [
          { time: '09:00', label: 'Morning', enabled: true },
          { time: '15:00', label: 'Afternoon', enabled: true },
          { time: '20:00', label: 'Evening', enabled: true },
        ];
        setWeekdaySlots(
          (s.notifications.digestSchedule?.weekdaySlots?.length ?? 0) > 0
            ? [...(s.notifications.digestSchedule?.weekdaySlots ?? [])]
            : defaultWeekday
        );
        setWeekendSlots([...(s.notifications.digestSchedule?.weekendSlots ?? [])]);
        setSchoolDays([...(s.notifications.digestSchedule?.schoolDays ?? ['mon', 'tue', 'wed', 'thu', 'fri'])]);
        setHolidayMode((s.notifications.digestSchedule?.holidayMode as 'normal' | 'pause' | 'reduced') ?? 'normal');
        setAutoSend(s.notifications.digestSchedule?.autoSend ?? true);
        setDigestRecipients((s.notifications.digestSchedule?.recipients as 'everybody' | 'nobody' | 'specific') ?? 'everybody');
        setSpecificRecipients([...(s.notifications.digestSchedule?.specificRecipients ?? [])]);
        setSnoozeUntil(s.notifications.digestSchedule?.snoozeUntil ?? null);
        setTimezone(s.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone);
        setGlanceEnabled(s.notifications.glanceSchedule?.enabled ?? true);
        setGlanceTime(s.notifications.glanceSchedule?.time ?? '07:00');
        setFrequency(s.notifications.frequency ?? 'balanced');
        setDaysBeforeDeadline(s.alerts.daysBeforeDeadline);
        setLoadFailed(false);
      } catch {
        // Either request failed, or its answer could not be read. Nothing here is the person's.
        setLoadFailed(true);
      } finally {
        setIsLoaded(true);
      }
  }, []);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  // A link to #phone (the sign-in and invitation emails, the dashboard's "Get a text each
  // school day" card) lands on the number and the opt-in. The cards above it load later and
  // push it down, so it is brought into view once the settings are shown.
  const scrolledToPhone = useRef(false);
  useEffect(() => {
    if (!isLoaded || loadFailed || scrolledToPhone.current) return;
    if (window.location.hash !== `#${TEXTS_SETTINGS_ANCHOR}`) return;
    const section = document.getElementById(TEXTS_SETTINGS_ANCHOR);
    if (section) {
      scrolledToPhone.current = true;
      section.scrollIntoView?.({ block: 'start' });
    }
  }, [isLoaded, loadFailed]);

  const retryLoad = async (): Promise<void> => {
    setIsRetrying(true);
    await loadSettings();
    setIsRetrying(false);
  };

  // What is still missing before alerts can go by text, said under the SMS switch.
  const smsNote = textAlertsNote({ phone, smsConsent, smsNotifications });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    // Before the load, and after one that failed, the fields hold defaults. They are not saved.
    if (!isLoaded || loadFailed) return;
    setIsSaving(true);
    setToast(null);

    // Only what this page shows is sent. The API keeps every field left out as it was saved,
    // including the ones no longer shown here because nothing reads them.
    const [settingsOk, consentsResult] = await Promise.all([
      settingsApi.update({
      timezone,
      profile: {
        phone,
        smsConsent,
      },
      notifications: {
        sms: smsNotifications,
        quietHours: {
          enabled: quietHoursEnabled,
          start: quietHoursStart,
          end: quietHoursEnd,
          criticalOverride: quietHoursCriticalOverride,
        },
        digestSchedule: {
          daily: { enabled: dailyDigestEnabled, time: dailyDigestTime },
          weekdaySlots,
          weekendSlots,
          schoolDays,
          holidayMode,
          autoSend,
          recipients: digestRecipients,
          specificRecipients,
          snoozeUntil,
        },
        glanceSchedule: { enabled: glanceEnabled, time: glanceTime },
        // A cleared field is left as it was saved, not sent as a time the API refuses.
        ...(isClockTime(textSummaryTime) ? { textSummaryTime } : {}),
        frequency,
      },
      alerts: {
        daysBeforeDeadline,
      },
    }),
      consentsApi.setServerAi(serverAiEnabled).catch(() => null),
    ]);

    const ok = settingsOk && consentsResult != null;
    setIsSaving(false);
    setToast(ok ? 'Saved' : 'Failed to save');
  };

  return (
    <div className="space-y-6" data-testid="dashboard-settings-page">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Settings</h1>
        <p className="text-gray-600 dark:text-gray-400">Manage your account preferences</p>
      </div>

      {loadFailed && (
        <FormErrorAlert data-testid="settings-load-failed" className="space-y-3 p-4">
          <p className="font-medium">Your settings could not be loaded.</p>
          <p>
            They are not shown, so that what you saved before cannot be replaced by mistake.
            Check your connection and try again.
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void retryLoad()}
            disabled={isRetrying}
            data-testid="button-retry-settings"
          >
            {isRetrying ? 'Loading...' : 'Try again'}
          </Button>
        </FormErrorAlert>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Monitor className="h-5 w-5" />
            Active sessions
          </CardTitle>
          <CardDescription>
            View and revoke sessions on other devices.
          </CardDescription>
        </CardHeader>
        <CardFooter>
          <Button variant="outline" asChild>
            <Link href="/dashboard/settings/sessions" data-testid="link-sessions">
              Manage sessions
            </Link>
          </Button>
        </CardFooter>
      </Card>

      <StudentLoginsSection />

      {oauthProviders.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Link2 className="h-5 w-5" />
              Linked accounts
            </CardTitle>
            <CardDescription>
              Sign-in methods linked to your account. You can unlink a provider if you have more than one.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {oauthProviders.map((provider) => (
              <div
                key={provider}
                className="flex items-center justify-between rounded-md border p-3"
                data-testid={`linked-${provider}`}
              >
                <span className="capitalize">{provider}</span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={oauthProviders.length <= 1 || unlinkingProvider !== null}
                  onClick={async () => {
                    setUnlinkingProvider(provider);
                    const result = await settingsApi.unlinkOAuth(provider);
                    setUnlinkingProvider(null);
                    if (result.success) {
                      setOauthProviders((prev) => prev.filter((p) => p !== provider));
                      setToast('Provider unlinked');
                    } else {
                      setToast(result.error ?? 'Failed to unlink');
                    }
                  }}
                  data-testid={`unlink-${provider}`}
                >
                  <Unlink className="mr-1 h-4 w-4" />
                  {unlinkingProvider === provider ? 'Unlinking...' : 'Unlink'}
                </Button>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {/* After a load that failed the fields hold defaults: they are not shown as the person's. */}
      <form
        onSubmit={handleSubmit}
        data-testid="settings-form"
        className={loadFailed ? 'hidden' : undefined}
      >
        {isLoaded && <span data-testid="settings-loaded" className="hidden" />}
        {toast && (
          <div role="alert" data-testid="toast" className="rounded-md border p-3 text-sm">
            {toast}
          </div>
        )}

        <Card>
          <CardHeader>
            <CardTitle>Profile</CardTitle>
            <CardDescription>Update your account information</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="profile-name">Name</Label>
              <Input
                id="profile-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                data-testid="settings-profile-name"
                disabled={isSaving || !isLoaded}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="profile-email">Email</Label>
              <Input
                id="profile-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                data-testid="settings-profile-email"
                disabled={isSaving || !isLoaded}
              />
            </div>
            {/* Emails and the dashboard link here: /dashboard/settings#phone. */}
            <div
              id={TEXTS_SETTINGS_ANCHOR}
              className="scroll-mt-20 space-y-4"
              data-testid="settings-phone-section"
            >
              <div className="space-y-2">
                <Label htmlFor="profile-phone">Mobile number</Label>
                <p id="profile-phone-hint" className="text-sm text-gray-600 dark:text-gray-400">
                  For a short text each school day with what&apos;s missing: add your mobile
                  number, tick the box below, then press Save at the bottom of the page.
                </p>
                <Input
                  id="profile-phone"
                  type="tel"
                  autoComplete="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  data-testid="settings-profile-phone"
                  disabled={isSaving || !isLoaded}
                  aria-describedby="profile-phone-hint"
                />
              </div>
              <SmsOptInCheckbox
                checked={smsConsent}
                onChange={(ticked) => {
                  setSmsConsent(ticked);
                  // The opt-in asks for texts: the SMS switch below follows it.
                  setSmsNotifications(smsSwitchAfterOptIn(ticked));
                }}
                disabled={isSaving || !isLoaded}
                id="settings-sms-consent"
              />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Server-side analysis</CardTitle>
            <CardDescription>
              Optional AI processing of synced materials (off by default). See our privacy policy.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="flex items-center justify-between gap-4">
              <div className="space-y-0.5">
                <Label htmlFor="server-ai">Analyze course files on Scholarmancy servers</Label>
                <p className="text-sm text-gray-600 dark:text-gray-400">{SERVER_AI_CONSENT_LABEL}</p>
              </div>
              <Switch
                id="server-ai"
                checked={serverAiEnabled}
                onCheckedChange={setServerAiEnabled}
                disabled={isSaving || !isLoaded}
                data-testid="switch-server-ai"
                aria-label="Enable server-side analysis of course materials"
              />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Notifications</CardTitle>
            <CardDescription>Configure how you receive notifications</CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            <p className="text-sm text-gray-600 dark:text-gray-400" data-testid="settings-per-child-note">
              How you hear about each child is set on that child&apos;s page, under{' '}
              <Link href="/dashboard/students" className="font-medium underline">
                Students › Alerts
              </Link>
              .
            </p>
            <div className="flex items-center justify-between">
              <div className="space-y-0.5">
                <Label htmlFor="notify-sms">SMS Notifications</Label>
                <p className="text-sm text-gray-600 dark:text-gray-400">Receive notifications via SMS</p>
              </div>
              <input
                id="notify-sms"
                name="notify-sms"
                data-testid="toggle-sms"
                type="checkbox"
                className="h-6 w-6 shrink-0 rounded border-gray-300"
                checked={smsNotifications}
                onChange={(e) => setSmsNotifications(e.target.checked)}
                disabled={isSaving || !isLoaded}
                aria-label="SMS notifications"
                aria-describedby={smsNote ? 'notify-sms-note' : undefined}
              />
            </div>
            {smsNote && (
              <p
                id="notify-sms-note"
                data-testid="sms-toggle-note"
                className="text-sm text-amber-700 dark:text-amber-400"
              >
                {smsNote}
              </p>
            )}
            {smsNotifications && (
              <div className="space-y-2" data-testid="text-summary-time-section">
                <div className="flex flex-wrap items-center gap-3">
                  <Label htmlFor="text-summary-time" className="whitespace-nowrap">
                    Text summary time
                  </Label>
                  <Input
                    id="text-summary-time"
                    data-testid="input-text-summary-time"
                    type="time"
                    value={textSummaryTime}
                    onChange={(e) => setTextSummaryTime(e.target.value)}
                    disabled={isSaving || !isLoaded}
                    className="w-32"
                    aria-describedby="text-summary-time-note"
                  />
                  <span className="text-xs text-gray-500 dark:text-gray-400">(your local time)</span>
                </div>
                <p id="text-summary-time-note" className="text-sm text-gray-600 dark:text-gray-400">
                  One text on school days when work is missing: how much for each child, what is
                  new, and a link to the details. It waits if this falls in your quiet hours.
                </p>
              </div>
            )}

            <div id="quiet-hours" className="scroll-mt-20 border-t pt-4 space-y-4">
              <div className="space-y-0.5">
                <h4 className="font-medium">Quiet Hours</h4>
                <p className="text-sm text-gray-600 dark:text-gray-400" data-testid="quiet-hours-note">
                  Texts, email and push wait until quiet hours end. A child asking for help still
                  reaches you by email and push at once.
                </p>
              </div>
              <div className="flex items-center justify-between">
                <Label htmlFor="quiet-hours-enabled">Do Not Disturb</Label>
                <Switch
                  id="quiet-hours-enabled"
                  aria-label="Do Not Disturb"
                  checked={quietHoursEnabled}
                  onCheckedChange={setQuietHoursEnabled}
                  disabled={isSaving || !isLoaded}
                />
              </div>
              {quietHoursEnabled && (
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="quiet-start">From</Label>
                    <Input
                      id="quiet-start"
                      type="time"
                      value={quietHoursStart}
                      onChange={(e) => setQuietHoursStart(e.target.value)}
                      disabled={isSaving || !isLoaded}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="quiet-end">To</Label>
                    <Input
                      id="quiet-end"
                      type="time"
                      value={quietHoursEnd}
                      onChange={(e) => setQuietHoursEnd(e.target.value)}
                      disabled={isSaving || !isLoaded}
                    />
                  </div>
                </div>
              )}
              <div className="flex items-center gap-2">
                <input
                  id="quiet-critical"
                  type="checkbox"
                  checked={quietHoursCriticalOverride}
                  onChange={(e) => setQuietHoursCriticalOverride(e.target.checked)}
                  disabled={isSaving || !isLoaded}
                />
                <Label htmlFor="quiet-critical">Let urgent alerts through by text during quiet hours</Label>
              </div>
            </div>

            <div className="border-t pt-4 space-y-4">
              <h4 className="font-medium">Digest Delivery</h4>

              <div className="flex items-center justify-between">
                <div className="space-y-0.5">
                  <Label htmlFor="auto-send">Auto-Send Digests</Label>
                  <p className="text-sm text-gray-600 dark:text-gray-400">
                    Automatically send digest emails on schedule.
                  </p>
                </div>
                <Switch
                  id="auto-send"
                  aria-label="Auto-Send Digests"
                  checked={autoSend}
                  onCheckedChange={setAutoSend}
                  disabled={isSaving || !isLoaded}
                />
              </div>
              {!autoSend && (
                <p className="text-sm text-muted-foreground">
                  Digests will only be sent when you manually trigger them from a student&apos;s page.
                </p>
              )}

              <div className="space-y-3">
                <Label>Who receives digests?</Label>
                {(['everybody', 'nobody', 'specific'] as const).map((opt) => (
                  <div key={opt} className="flex items-center gap-2">
                    <input
                      type="radio"
                      id={`recipients-${opt}`}
                      name="digest-recipients"
                      value={opt}
                      checked={digestRecipients === opt}
                      onChange={() => setDigestRecipients(opt)}
                      disabled={isSaving || !isLoaded}
                    />
                    <Label htmlFor={`recipients-${opt}`} className="font-normal">
                      {opt === 'everybody'
                        ? 'Everybody (all linked parents/guardians)'
                        : opt === 'nobody'
                          ? 'Nobody (pause all recipients)'
                          : 'Specific people only'}
                    </Label>
                  </div>
                ))}
                {digestRecipients === 'specific' && (
                  <div className="ml-6 space-y-2">
                    <p className="text-sm text-muted-foreground">
                      Enter email addresses (one per line) that should receive digest emails.
                    </p>
                    <textarea
                      aria-label="Digest recipient email addresses"
                      className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                      rows={3}
                      placeholder="parent@example.com&#10;guardian@example.com"
                      value={specificRecipients.join('\n')}
                      onChange={(e) =>
                        setSpecificRecipients(
                          e.target.value
                            .split('\n')
                            .map((s) => s.trim())
                            .filter(Boolean)
                        )
                      }
                      disabled={isSaving || !isLoaded}
                    />
                  </div>
                )}
              </div>

              <div className="space-y-3">
                <Label>Snooze Digests</Label>
                {snoozeUntil ? (
                  <div className="flex items-center gap-3">
                    <p className="text-sm">
                      Snoozed until{' '}
                      <span className="font-medium">
                        {new Date(snoozeUntil + 'T00:00:00').toLocaleDateString(undefined, {
                          year: 'numeric',
                          month: 'long',
                          day: 'numeric',
                        })}
                      </span>
                    </p>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setSnoozeUntil(null)}
                      disabled={isSaving || !isLoaded}
                    >
                      Cancel Snooze
                    </Button>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <p className="text-sm text-muted-foreground">
                      Pause all digest emails until a specific date.
                    </p>
                    <div className="flex items-center gap-2">
                      <Input
                        type="date"
                        aria-label="Snooze digests until date"
                        value={snoozeInput}
                        onChange={(e) => setSnoozeInput(e.target.value)}
                        min={new Date(Date.now() + 86400000).toISOString().slice(0, 10)}
                        className="w-48"
                        disabled={isSaving || !isLoaded}
                      />
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          if (snoozeInput) setSnoozeUntil(snoozeInput);
                        }}
                        disabled={isSaving || !isLoaded || !snoozeInput}
                      >
                        Snooze
                      </Button>
                    </div>
                    <div className="flex gap-2">
                      {[
                        { label: '1 week', days: 7 },
                        { label: '2 weeks', days: 14 },
                        { label: '1 month', days: 30 },
                      ].map((opt) => (
                        <Button
                          key={opt.label}
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            const d = new Date();
                            d.setDate(d.getDate() + opt.days);
                            setSnoozeUntil(d.toISOString().slice(0, 10));
                          }}
                          disabled={isSaving || !isLoaded}
                        >
                          {opt.label}
                        </Button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className="border-t pt-4 space-y-4">
              <h4 className="font-medium">Timezone</h4>
              <p className="text-sm text-gray-600 dark:text-gray-400">
                All email times use your local timezone.
              </p>
              <select
                data-testid="select-timezone"
                aria-label="Timezone"
                className="w-full rounded-md border px-3 py-2 text-sm bg-background"
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
                disabled={isSaving || !isLoaded}
              >
                {Intl.supportedValuesOf('timeZone').map((tz) => (
                  <option key={tz} value={tz}>{tz.replace(/_/g, ' ')}</option>
                ))}
              </select>
            </div>

            <div className="border-t pt-4 space-y-4">
              <div className="flex items-center justify-between">
                <div className="space-y-0.5">
                  <h4 className="font-medium">Student at a Glance</h4>
                  <p className="text-sm text-gray-600 dark:text-gray-400">
                    Daily per-student snapshot with grades, missing work, and upcoming deadlines.
                  </p>
                </div>
                <Switch
                  id="glance-enabled"
                  data-testid="toggle-glance"
                  aria-label="Student at a Glance"
                  checked={glanceEnabled}
                  onCheckedChange={setGlanceEnabled}
                  disabled={isSaving || !isLoaded}
                />
              </div>
              {glanceEnabled && (
                <div className="flex items-center gap-3">
                  <Label htmlFor="glance-time" className="text-sm whitespace-nowrap">Send at</Label>
                  <Input
                    id="glance-time"
                    data-testid="input-glance-time"
                    type="time"
                    value={glanceTime}
                    onChange={(e) => setGlanceTime(e.target.value)}
                    disabled={isSaving || !isLoaded}
                    className="w-32"
                  />
                  <span className="text-xs text-gray-500 dark:text-gray-400">(your local time)</span>
                </div>
              )}
            </div>

            <div className={`border-t pt-4 space-y-4${!autoSend ? ' opacity-50' : ''}`}>
              <h4 className="font-medium">Alert Digest Schedule</h4>
              <p className="text-sm text-gray-600 dark:text-gray-400">
                Sends only when there are new alerts. School days vs weekend can have different times.
              </p>

              <div className="flex gap-2 border-b">
                <button
                  type="button"
                  onClick={() => setDigestTab('weekday')}
                  className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors ${
                    digestTab === 'weekday'
                      ? 'border-green-500 text-green-700 dark:text-green-400'
                      : 'border-transparent text-gray-500 hover:text-gray-700 dark:text-gray-400'
                  }`}
                  data-testid="digest-tab-weekday"
                >
                  School Days
                </button>
                <button
                  type="button"
                  onClick={() => setDigestTab('weekend')}
                  className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors ${
                    digestTab === 'weekend'
                      ? 'border-green-500 text-green-700 dark:text-green-400'
                      : 'border-transparent text-gray-500 hover:text-gray-700 dark:text-gray-400'
                  }`}
                  data-testid="digest-tab-weekend"
                >
                  Weekend
                </button>
              </div>

              {digestTab === 'weekday' && (
                <div className="flex flex-wrap gap-3 items-center">
                  {weekdaySlots.map((slot, index) => {
                    const [h, m] = slot.time.split(':').map(Number);
                    const displayTime = h === 0 ? '12:' + String(m).padStart(2, '0') + ' AM' : h < 12 ? `${h}:${String(m).padStart(2, '0')} AM` : h === 12 ? '12:' + String(m).padStart(2, '0') + ' PM' : `${h - 12}:${String(m).padStart(2, '0')} PM`;
                    return (
                      <div key={`wd-${index}-${slot.time}`} className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={isSaving || !isLoaded}
                          aria-label={`${slot.label} digest at ${displayTime}, ${slot.enabled ? 'enabled' : 'disabled'}`}
                          aria-pressed={slot.enabled}
                          onClick={() => {
                            setWeekdaySlots((prev) =>
                              prev.map((s, i) => (i === index ? { ...s, enabled: !s.enabled } : s))
                            );
                          }}
                          className={`flex flex-col items-center rounded-lg border-2 px-4 py-2.5 text-sm font-medium transition-colors ${
                            slot.enabled
                              ? 'border-green-500 bg-green-50 text-green-700 dark:border-green-400 dark:bg-green-900/30 dark:text-green-300'
                              : 'border-gray-200 bg-white text-gray-500 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-400'
                          }`}
                          data-testid={`digest-weekday-${slot.time}`}
                        >
                          <span className="text-base font-semibold">{displayTime}</span>
                          <span className="text-xs opacity-75">{slot.label}</span>
                        </button>
                        <button
                          type="button"
                          aria-label="Edit time"
                          onClick={(e) => {
                            e.stopPropagation();
                            setEditSlot({ group: 'weekday', index });
                          }}
                          disabled={isSaving || !isLoaded}
                          className="p-2 rounded-md text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-800"
                          data-testid={`edit-weekday-${index}`}
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                        {weekdaySlots.length > 1 && (
                          <button
                            type="button"
                            aria-label="Remove slot"
                            onClick={() => setWeekdaySlots((prev) => prev.filter((_, i) => i !== index))}
                            disabled={isSaving || !isLoaded}
                            className="p-2 rounded-md text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20"
                          >
                            <XCircle className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                  {weekdaySlots.length < 10 && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setWeekdaySlots((prev) => [...prev, { time: '12:00', label: 'Custom', enabled: true }])}
                      disabled={isSaving || !isLoaded}
                      data-testid="add-weekday-slot"
                    >
                      <Plus className="h-4 w-4 mr-1" />
                      Add time
                    </Button>
                  )}
                </div>
              )}

              {digestTab === 'weekend' && (
                <div className="flex flex-wrap gap-3 items-center">
                  {weekendSlots.length === 0 ? (
                    <p className="text-sm text-gray-500 dark:text-gray-400">No weekend digest times. Add one if you want digests on weekends.</p>
                  ) : (
                    weekendSlots.map((slot, index) => {
                      const [h, m] = slot.time.split(':').map(Number);
                      const displayTime = h === 0 ? '12:' + String(m).padStart(2, '0') + ' AM' : h < 12 ? `${h}:${String(m).padStart(2, '0')} AM` : h === 12 ? '12:' + String(m).padStart(2, '0') + ' PM' : `${h - 12}:${String(m).padStart(2, '0')} PM`;
                      return (
                        <div key={`we-${index}-${slot.time}`} className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={isSaving || !isLoaded}
                            aria-label={`${slot.label} digest at ${displayTime}, ${slot.enabled ? 'enabled' : 'disabled'}`}
                            aria-pressed={slot.enabled}
                            onClick={() => {
                              setWeekendSlots((prev) =>
                                prev.map((s, i) => (i === index ? { ...s, enabled: !s.enabled } : s))
                              );
                            }}
                            className={`flex flex-col items-center rounded-lg border-2 px-4 py-2.5 text-sm font-medium transition-colors ${
                              slot.enabled
                                ? 'border-green-500 bg-green-50 text-green-700 dark:border-green-400 dark:bg-green-900/30 dark:text-green-300'
                                : 'border-gray-200 bg-white text-gray-500 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-400'
                            }`}
                            data-testid={`digest-weekend-${slot.time}`}
                          >
                            <span className="text-base font-semibold">{displayTime}</span>
                            <span className="text-xs opacity-75">{slot.label}</span>
                          </button>
                          <button
                            type="button"
                            aria-label="Edit time"
                            onClick={(e) => {
                              e.stopPropagation();
                              setEditSlot({ group: 'weekend', index });
                            }}
                            disabled={isSaving || !isLoaded}
                            className="p-2 rounded-md text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-800"
                            data-testid={`edit-weekend-${index}`}
                          >
                            <Pencil className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            aria-label="Remove slot"
                            onClick={() => setWeekendSlots((prev) => prev.filter((_, i) => i !== index))}
                            disabled={isSaving || !isLoaded}
                            className="p-2 rounded-md text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20"
                          >
                            <XCircle className="h-4 w-4" />
                          </button>
                        </div>
                      );
                    })
                  )}
                  {weekendSlots.length < 10 && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setWeekendSlots((prev) => [...prev, { time: '10:00', label: 'Weekend', enabled: true }])}
                      disabled={isSaving || !isLoaded}
                      data-testid="add-weekend-slot"
                    >
                      <Plus className="h-4 w-4 mr-1" />
                      Add time
                    </Button>
                  )}
                </div>
              )}

              {editSlot && (editSlot.group === 'weekday' ? weekdaySlots[editSlot.index] : weekendSlots[editSlot.index]) && (
                <EditDigestSlotDialog
                  open={!!editSlot}
                  onOpenChange={(open) => !open && setEditSlot(null)}
                  slot={
                    editSlot.group === 'weekday'
                      ? weekdaySlots[editSlot.index]!
                      : weekendSlots[editSlot.index]!
                  }
                  onSave={(updated) => {
                    if (editSlot.group === 'weekday') {
                      setWeekdaySlots((prev) => prev.map((s, i) => (i === editSlot.index ? updated : s)));
                    } else {
                      setWeekendSlots((prev) => prev.map((s, i) => (i === editSlot.index ? updated : s)));
                    }
                    setEditSlot(null);
                  }}
                  onRemove={
                    editSlot.group === 'weekend'
                      ? () => {
                          setWeekendSlots((prev) => prev.filter((_, i) => i !== editSlot.index));
                          setEditSlot(null);
                        }
                      : editSlot.group === 'weekday' && weekdaySlots.length > 1
                        ? () => {
                            setWeekdaySlots((prev) => prev.filter((_, i) => i !== editSlot.index));
                            setEditSlot(null);
                          }
                        : undefined
                  }
                  allowRemove={editSlot.group === 'weekend' || (editSlot.group === 'weekday' && weekdaySlots.length > 1)}
                />
              )}

              <div className="border-t pt-4 space-y-3">
                <h5 className="text-sm font-medium text-gray-500 dark:text-gray-400">Holidays</h5>
                <div className="flex flex-wrap items-center gap-4">
                  <Label htmlFor="holiday-mode">During school holidays</Label>
                  <select
                    id="holiday-mode"
                    value={holidayMode}
                    onChange={(e) => setHolidayMode(e.target.value as 'normal' | 'pause' | 'reduced')}
                    disabled={isSaving || !isLoaded}
                    className="flex h-9 rounded-md border border-input bg-transparent px-3 py-1 text-sm"
                    data-testid="holiday-mode"
                  >
                    <option value="normal">Normal (send digests as usual)</option>
                    <option value="pause">Pause (no digests during breaks)</option>
                    <option value="reduced">Reduced (only critical alerts)</option>
                  </select>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void settingsApi.suggestHolidays().then((r) => r && setToast(r.suggestion))}
                    disabled={isSaving || !isLoaded}
                    data-testid="ai-suggest-holidays"
                  >
                    AI Suggest
                  </Button>
                </div>
              </div>
            </div>

            <div className="border-t pt-4 space-y-4" data-testid="hold-for-digest-section">
              <div className="flex items-center justify-between gap-4">
                <div className="space-y-0.5">
                  <Label htmlFor="hold-for-digest">Hold alerts for my digest</Label>
                  <p className="text-sm text-gray-600 dark:text-gray-400">
                    On: texts wait for your daily text summary, and the emails you pick below
                    wait for your digest. Off: each alert comes as it happens. Push is never held
                    for the digest. A choice made on a child&apos;s page wins for that child.
                  </p>
                </div>
                <Switch
                  id="hold-for-digest"
                  aria-label="Hold alerts for my digest"
                  checked={dailyDigestEnabled}
                  onCheckedChange={setDailyDigestEnabled}
                  disabled={isSaving || !isLoaded}
                  data-testid="toggle-hold-for-digest"
                />
              </div>
              {dailyDigestEnabled && (
                <div className="space-y-2">
                  <Label>Which alert emails wait</Label>
                  {/* Three choices in a row are wider than a narrow phone: they wrap. */}
                  <div className="flex flex-wrap gap-x-4 gap-y-2" data-testid="frequency-options">
                    {FREQUENCY_CHOICES.map((f) => (
                      <label key={f.value} className="flex items-center gap-2">
                        <input
                          type="radio"
                          name="frequency"
                          value={f.value}
                          checked={frequency === f.value}
                          onChange={() => setFrequency(f.value)}
                          disabled={isSaving || !isLoaded}
                        />
                        {f.label}
                      </label>
                    ))}
                  </div>
                  <p className="text-sm text-gray-600 dark:text-gray-400" data-testid="frequency-hint">
                    {FREQUENCY_CHOICES.find((f) => f.value === frequency)?.hint}
                  </p>
                </div>
              )}
            </div>
          </CardContent>
        </Card>

        <Card data-testid="deadline-settings">
          <CardHeader>
            <CardTitle>Deadline alerts</CardTitle>
            <CardDescription>How far ahead upcoming work is flagged</CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            <div className="space-y-2">
              <Label htmlFor="daysBeforeDeadline">Warn about work due within this many days</Label>
              <Input
                id="daysBeforeDeadline"
                type="number"
                min={0}
                max={30}
                value={daysBeforeDeadline}
                onChange={(e) => setDaysBeforeDeadline(Number(e.target.value))}
                data-testid="days-before-deadline"
                disabled={isSaving || !isLoaded}
              />
            </div>
          </CardContent>
          <CardFooter>
            <Button
              type="submit"
              disabled={isSaving || !isLoaded || loadFailed}
              data-testid="button-save-settings"
            >
              <Save className="mr-2 h-4 w-4" />
              {isSaving ? 'Saving...' : 'Save Changes'}
            </Button>
          </CardFooter>
        </Card>
      </form>

      {/* The history of what was sent is one page, Messages: not a second list here. */}
      <Card data-testid="messages-link-card">
        <CardContent>
          <p className="flex items-start gap-2 text-sm">
            <Inbox className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span>
              Every email, text and app notification we sent you is in{' '}
              <Link
                href="/dashboard/messages"
                className="font-semibold text-primary hover:underline"
                data-testid="link-messages"
              >
                Messages
              </Link>
              .
            </span>
          </p>
        </CardContent>
      </Card>

      <Card data-testid="card-delete-account">
        <CardHeader>
          <CardTitle>Danger zone</CardTitle>
          <CardDescription>
            Permanently delete your Scholarmancy account and all household data on our servers.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Link
            href="/delete-account"
            className="text-sm font-semibold text-red-600 hover:underline dark:text-red-400"
            data-testid="link-delete-account"
          >
            Delete account
          </Link>
        </CardContent>
      </Card>
    </div>
  );
}
