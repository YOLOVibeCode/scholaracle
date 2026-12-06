'use client';

import { useCallback, useEffect, useState } from 'react';
import type { ISharingPerson, StudentAccess } from '@scholaracle/contracts';
import { BellRing } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ErrorDisplay } from '@/components/common';
import {
  MyAlertsPanel,
  type IAccountTextsView,
} from '@/components/dashboard/sharing/MyAlertsPanel';
import { sharingApi } from '@/lib/api/sharing';
import { settingsApi } from '@/lib/api/settings';
import type { ISessionUser } from '@/lib/auth/sessionUser';
import { useAsyncData } from '@/lib/hooks';
import { canEditOwnAlerts } from '@/lib/sharing/access';
import {
  contactPatch,
  draftFromPerson,
  ownerPrefsRequest,
  silenced,
  type IMyAlertsDraft,
} from '@/lib/sharing/myAlerts';

export interface MyChildAlertsCardProps {
  readonly studentId: string;
  readonly studentName: string;
  /** The viewer's access to this student: the owner saves through their own route. */
  readonly access: StudentAccess;
  /** The signed-in user, to find their own row. */
  readonly viewer: ISessionUser | null;
}

interface INotice {
  readonly kind: 'ok' | 'error';
  readonly text: string;
}

/** The viewer's own row: the owner row for the owner, their accepted row for anyone else. */
function myRow(
  people: readonly ISharingPerson[] | null,
  access: StudentAccess,
  viewer: ISessionUser | null
): ISharingPerson | undefined {
  if (!people) return undefined;
  if (access === 'owner') return people.find((p) => p.isOwner);
  return people.find((p) => !p.isOwner && canEditOwnAlerts(p, viewer));
}

/**
 * Whether the signed-in account sends texts now (the API's accountTextsOn), and whether it has
 * a number: the owner's texts and every other adult's follow their own account.
 */
async function loadMyTexts(): Promise<IAccountTextsView | undefined> {
  try {
    const s = await settingsApi.load();
    const phone = s.profile?.phone?.trim() ?? '';
    return {
      on: phone !== '' && s.profile?.smsConsent === true && s.notifications.sms === true,
      hasNumber: phone !== '',
    };
  } catch {
    return undefined;
  }
}

/**
 * "How you hear about <child>": the signed-in adult's own alert settings for this child, on the
 * child's Alerts tab. The same panel for the owner and for every shared adult; nobody sets
 * another adult's alerts here.
 */
export function MyChildAlertsCard({
  studentId,
  studentName,
  access,
  viewer,
}: MyChildAlertsCardProps) {
  const fetchPeople = useCallback(() => sharingApi.listPeople(studentId), [studentId]);
  const { data: people, isLoading, error, retry } = useAsyncData(fetchPeople, { retryCount: 1 });
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<INotice | null>(null);
  const [myTexts, setMyTexts] = useState<IAccountTextsView | undefined>(undefined);

  useEffect(() => {
    let isCurrent = true;
    void loadMyTexts().then((texts) => {
      if (isCurrent) setMyTexts(texts);
    });
    return () => {
      isCurrent = false;
    };
  }, []);

  const me = myRow(people, access, viewer);

  const run = async (send: (row: ISharingPerson) => Promise<unknown>, okText: string) => {
    if (!me) return;
    setSaving(true);
    setNotice(null);
    try {
      await send(me);
      setNotice({ kind: 'ok', text: okText });
      retry();
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'That did not save. Try again.',
      });
    } finally {
      setSaving(false);
    }
  };

  const save = (draft: IMyAlertsDraft): Promise<void> =>
    run(
      (row) =>
        row.isOwner
          ? sharingApi.setOwnerAlertPrefs(studentId, ownerPrefsRequest(draft))
          : sharingApi.updatePerson(studentId, row.email ?? '', contactPatch(draft)),
      `Saved. This is how you will hear about ${studentName}.`
    );

  const silence = (): Promise<void> =>
    run(
      (row) =>
        row.isOwner
          ? // The owner's route replaces everything: silence what is saved, not unsaved edits.
            sharingApi.setOwnerAlertPrefs(
              studentId,
              ownerPrefsRequest(silenced(draftFromPerson(row)))
            )
          : sharingApi.updatePerson(studentId, row.email ?? '', {
              receiveAlerts: false,
              alertChannels: [],
            }),
      `${studentName} is silenced for you. Turn alerts back on any time.`
    );

  return (
    <Card data-testid="my-child-alerts-card">
      <CardHeader>
        <div className="flex items-start gap-2">
          <BellRing className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
          <div className="min-w-0">
            <CardTitle className="text-base">How you hear about {studentName}</CardTitle>
            <CardDescription>
              Just for you. Every adult who follows {studentName} sets their own.
            </CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {error && !isLoading && (
          <ErrorDisplay
            error={error}
            title="Your alert settings could not be loaded"
            onRetry={retry}
          />
        )}
        {isLoading && !people && (
          <p className="text-sm text-muted-foreground" data-testid="my-child-alerts-loading">
            Loading…
          </p>
        )}
        {people && !me && (
          <p className="text-sm text-muted-foreground" data-testid="my-child-alerts-missing">
            Your own alert settings for {studentName} were not found. Sign out and in again, then
            try once more.
          </p>
        )}
        {notice && (
          <p
            className={`text-sm ${notice.kind === 'ok' ? 'text-green-700 dark:text-green-400' : 'text-destructive'}`}
            role={notice.kind === 'error' ? 'alert' : 'status'}
            data-testid="my-child-alerts-notice"
          >
            {notice.text}
          </p>
        )}
        {me && (
          <MyAlertsPanel
            // What the server holds changed (a save, a reload): start again from it.
            key={JSON.stringify(draftFromPerson(me))}
            studentName={studentName}
            person={me}
            accountTexts={myTexts}
            saving={saving}
            onSave={(draft) => void save(draft)}
            onSilence={() => void silence()}
          />
        )}
      </CardContent>
    </Card>
  );
}
