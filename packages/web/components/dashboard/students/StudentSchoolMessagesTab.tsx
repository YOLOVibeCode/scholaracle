'use client';

import { useAsyncData } from '@/lib/hooks';
import { studentsApi, type ISchoolMessage } from '@/lib/api/students';

export interface StudentSchoolMessagesTabProps {
  readonly studentId: string;
}

function formatWhen(value: string): string {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString();
}

export function StudentSchoolMessagesTab({
  studentId,
}: StudentSchoolMessagesTabProps) {
  const { data, isLoading, error, retry } = useAsyncData(
    () => studentsApi.getSchoolMessages(studentId),
    { retryCount: 1 }
  );

  if (isLoading) {
    return <p className="text-sm text-muted-foreground">Loading school messages…</p>;
  }
  if (error) {
    return (
      <div>
        <p className="text-sm text-destructive">{error}</p>
        <button type="button" className="text-sm underline" onClick={() => retry()}>
          Try again
        </button>
      </div>
    );
  }
  const messages: readonly ISchoolMessage[] = data?.messages ?? [];
  if (messages.length === 0) {
    return (
      <p className="text-sm text-muted-foreground" data-testid="school-messages-empty">
        No school messages yet. Sync ParentSquare from the phone to fill this list.
      </p>
    );
  }
  return (
    <ul className="space-y-3" data-testid="school-messages-list">
      {messages.map((m) => (
        <li key={m.id} className="rounded border p-3" data-testid={`school-message-${m.id}`}>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="font-medium">{m.subject}</h3>
            <span className="text-xs text-muted-foreground">{formatWhen(m.sentAt)}</span>
          </div>
          <p className="text-sm text-muted-foreground">{m.senderName}</p>
          <p className="mt-1 text-sm whitespace-pre-wrap">{m.body}</p>
          {m.attachments && m.attachments.length > 0 ? (
            <ul className="mt-2 text-sm">
              {m.attachments.map((a) => (
                <li key={`${m.id}-${a.name}`}>{a.name}</li>
              ))}
            </ul>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
