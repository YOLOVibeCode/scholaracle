'use client';

import { useCallback } from 'react';
import Link from 'next/link';
import { Inbox } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { MessageRow } from '@/components/dashboard/messages/MessageBits';
import { messagesApi } from '@/lib/api/messages';
import { useAsyncData } from '@/lib/hooks';
import { messagesHref } from '@/lib/messages/messageWords';

/** How many of the latest messages the card lists. */
export const RECENT_MESSAGES_LIMIT = 5;

export interface RecentMessagesCardProps {
  readonly studentId: string;
  readonly studentName: string;
}

/**
 * "Recent messages about <child> sent to you", on the child's Alerts tab: the signed-in
 * adult's own latest messages about this child, and a link to all of them on Messages.
 */
export function RecentMessagesCard({ studentId, studentName }: RecentMessagesCardProps) {
  const fetchRecent = useCallback(
    async () => (await messagesApi.list({ studentId, limit: RECENT_MESSAGES_LIMIT })).data,
    [studentId]
  );
  const { data: messages, isLoading, error, retry } = useAsyncData(fetchRecent);

  return (
    <Card data-testid="recent-messages-card">
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="flex min-w-0 items-start gap-2">
            <Inbox className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <div className="min-w-0">
              <CardTitle className="text-base">
                Recent messages about {studentName} sent to you
              </CardTitle>
              <CardDescription>
                Only yours. Every adult who follows {studentName} sees their own.
              </CardDescription>
            </div>
          </div>
          <Link
            href={messagesHref(studentId)}
            className="text-sm font-medium text-primary hover:underline"
            data-testid="link-see-all-messages"
          >
            See all
          </Link>
        </div>
      </CardHeader>
      <CardContent>
        {isLoading && !messages ? (
          <p className="text-sm text-muted-foreground" data-testid="recent-messages-loading">
            Loading…
          </p>
        ) : error ? (
          <div className="flex flex-wrap items-center gap-2" data-testid="recent-messages-error">
            <p className="text-sm text-destructive">Your messages could not be loaded.</p>
            <Button variant="outline" size="sm" onClick={retry}>
              Try again
            </Button>
          </div>
        ) : !messages || messages.length === 0 ? (
          <p className="text-sm text-muted-foreground" data-testid="recent-messages-empty">
            Nothing has been sent to you about {studentName} yet.
          </p>
        ) : (
          <ul className="space-y-2" data-testid="recent-messages-list">
            {messages.map((message) => (
              <MessageRow key={message.id} message={message} withDay showChildren={false} />
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
