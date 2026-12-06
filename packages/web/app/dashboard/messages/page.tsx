'use client';

import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Inbox } from 'lucide-react';
import type { IMessageSummary, MessageChannel } from '@scholaracle/contracts';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { ErrorDisplay, LoadingSkeleton } from '@/components/common';
import { MessageRow } from '@/components/dashboard/messages/MessageBits';
import { ApiClientError } from '@/lib/api/client';
import { messagesApi } from '@/lib/api/messages';
import { studentsApi, type IStudent } from '@/lib/api/students';
import { FILTER_CHANNELS, groupByDay } from '@/lib/messages/messageWords';

/** Messages per page. The API gives at most 100. */
const PAGE_SIZE = 25;

const CHANNEL_FILTER_LABELS: Readonly<Record<'' | MessageChannel, string>> = {
  '': 'All',
  email: 'Emails',
  sms: 'Texts',
  push: 'App notifications',
  in_app: 'In the app',
};

function filterChannelOf(value: string | null): MessageChannel | '' {
  return FILTER_CHANNELS.find((channel) => channel === value) ?? '';
}

interface ILoadError {
  readonly text: string;
  /** The `studentId` in the address is not a child this adult can see (the API's 404). */
  readonly isUnknownChild: boolean;
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : 'Your messages could not be loaded.';
}

/**
 * Messages: every email, text and app notification sent to the signed-in adult, newest first,
 * by day. Narrowed by child (`?studentId=`) and channel (`?channel=`), both kept in the address
 * so "See all" on a child's page opens it narrowed, and Back keeps the choice.
 */
function MessagesPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const studentId = searchParams.get('studentId') ?? '';
  const channel = filterChannelOf(searchParams.get('channel'));
  const isFiltered = studentId !== '' || channel !== '';

  const [children, setChildren] = useState<readonly IStudent[]>([]);
  const [messages, setMessages] = useState<readonly IMessageSummary[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState<ILoadError | null>(null);
  const [moreError, setMoreError] = useState<string | null>(null);
  /** Bumped by every first-page load: an answer to an older one is dropped. */
  const requestRef = useRef(0);

  useEffect(() => {
    let isCurrent = true;
    studentsApi
      .getAll()
      .then((list) => {
        if (isCurrent) setChildren(Array.isArray(list) ? list : []);
      })
      .catch(() => undefined);
    return () => {
      isCurrent = false;
    };
  }, []);

  const loadFirstPage = useCallback(async () => {
    const request = ++requestRef.current;
    setIsLoading(true);
    setLoadError(null);
    setMoreError(null);
    try {
      const page = await messagesApi.list({
        limit: PAGE_SIZE,
        ...(studentId ? { studentId } : {}),
        ...(channel ? { channel } : {}),
      });
      if (request !== requestRef.current) return;
      setMessages(page.data);
      setNextCursor(page.nextCursor);
    } catch (err) {
      if (request !== requestRef.current) return;
      setMessages([]);
      setNextCursor(null);
      const isUnknownChild =
        studentId !== '' && err instanceof ApiClientError && err.status === 404;
      setLoadError({
        text: isUnknownChild
          ? 'That child is not on your account, or you no longer follow them.'
          : errorText(err),
        isUnknownChild,
      });
    } finally {
      if (request === requestRef.current) setIsLoading(false);
    }
  }, [studentId, channel]);

  useEffect(() => {
    void loadFirstPage();
  }, [loadFirstPage]);

  const loadMore = async (): Promise<void> => {
    if (!nextCursor || isLoadingMore) return;
    const request = requestRef.current;
    setIsLoadingMore(true);
    setMoreError(null);
    try {
      const page = await messagesApi.list({
        cursor: nextCursor,
        limit: PAGE_SIZE,
        ...(studentId ? { studentId } : {}),
        ...(channel ? { channel } : {}),
      });
      if (request !== requestRef.current) return;
      setMessages((shown) => {
        const seen = new Set(shown.map((m) => m.id));
        return [...shown, ...page.data.filter((m) => !seen.has(m.id))];
      });
      setNextCursor(page.nextCursor);
    } catch (err) {
      if (request === requestRef.current) setMoreError(errorText(err));
    } finally {
      setIsLoadingMore(false);
    }
  };

  /** Puts a filter in the address; the list follows the address. */
  const setFilter = (name: 'studentId' | 'channel', value: string): void => {
    const params = new URLSearchParams(searchParams.toString());
    if (value) params.set(name, value);
    else params.delete(name);
    const qs = params.toString();
    router.replace(qs ? `/dashboard/messages?${qs}` : '/dashboard/messages', { scroll: false });
  };

  const showAll = (): void => {
    router.replace('/dashboard/messages', { scroll: false });
  };

  const isKnownChild = children.some((child) => child.id === studentId);
  const days = groupByDay(messages);

  return (
    <div className="space-y-6" data-testid="messages-page">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Messages</h1>
        <p className="text-gray-600 dark:text-gray-400">
          Every email, text and app notification Scholarmancy sent you, newest first. Kept for a
          year.
        </p>
      </div>

      <div className="flex flex-wrap items-end gap-3" data-testid="message-filters">
        {(children.length > 0 || studentId !== '') && (
          <label className="flex w-full min-w-0 flex-col gap-1 text-sm sm:w-56">
            <span className="font-medium">Child</span>
            <select
              className="h-10 w-full rounded-md border bg-background px-3 text-sm"
              value={studentId}
              onChange={(e) => setFilter('studentId', e.target.value)}
              data-testid="filter-child"
            >
              <option value="">All children</option>
              {children.map((child) => (
                <option key={child.id} value={child.id}>
                  {child.name}
                </option>
              ))}
              {studentId !== '' && !isKnownChild && (
                <option value={studentId}>The child in the link</option>
              )}
            </select>
          </label>
        )}
        <div role="group" aria-label="Channel" className="flex flex-wrap gap-2">
          {(['', ...FILTER_CHANNELS] as const).map((value) => (
            <Button
              key={value || 'all'}
              type="button"
              size="sm"
              variant={channel === value ? 'default' : 'outline'}
              aria-pressed={channel === value}
              onClick={() => setFilter('channel', value)}
              data-testid={`filter-channel-${value || 'all'}`}
            >
              {CHANNEL_FILTER_LABELS[value]}
            </Button>
          ))}
        </div>
      </div>

      {isLoading && messages.length === 0 ? (
        <LoadingSkeleton variant="list" count={4} />
      ) : loadError ? (
        <div className="space-y-3">
          <ErrorDisplay
            error={loadError.text}
            title="Messages could not be shown"
            onRetry={loadError.isUnknownChild ? undefined : () => void loadFirstPage()}
          />
          {loadError.isUnknownChild && (
            <Button variant="outline" size="sm" onClick={showAll} data-testid="button-show-all">
              Show all messages
            </Button>
          )}
        </div>
      ) : messages.length === 0 ? (
        <Card data-testid="messages-empty">
          <CardContent className="py-6 text-center">
            <Inbox className="mx-auto mb-3 h-10 w-10 text-muted-foreground/60" aria-hidden="true" />
            {isFiltered ? (
              <>
                <p className="font-medium">No messages match these filters.</p>
                <Button variant="outline" size="sm" className="mt-3" onClick={showAll}>
                  Show all messages
                </Button>
              </>
            ) : (
              <>
                <p className="font-medium">Nothing has been sent to you yet.</p>
                <p className="mx-auto mt-2 max-w-prose text-sm text-muted-foreground">
                  The alerts, daily summaries, reminders and sign-in links Scholarmancy emails or
                  texts you, or sends to the app, will be listed here, with whether each one
                  arrived. Choose what you get in{' '}
                  <Link href="/dashboard/settings" className="font-medium text-primary hover:underline">
                    Settings
                  </Link>{' '}
                  and on each child&apos;s Alerts tab.
                </p>
              </>
            )}
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-6" data-testid="messages-list" aria-busy={isLoading}>
          {days.map((day) => (
            <section key={day.key} aria-labelledby={`messages-day-${day.key}`}>
              <h2
                id={`messages-day-${day.key}`}
                className="mb-2 text-sm font-semibold text-muted-foreground"
                data-testid="messages-day"
              >
                {day.heading}
              </h2>
              <ul className="space-y-2">
                {day.messages.map((message) => (
                  <MessageRow key={message.id} message={message} />
                ))}
              </ul>
            </section>
          ))}
          {moreError && (
            <p className="text-sm text-destructive" role="alert">
              {moreError}
            </p>
          )}
          {nextCursor && (
            <div className="flex justify-center">
              <Button
                variant="outline"
                onClick={() => void loadMore()}
                disabled={isLoadingMore}
                data-testid="button-load-more"
              >
                {isLoadingMore ? 'Loading…' : 'Load more'}
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default function MessagesPage() {
  return (
    <Suspense
      fallback={
        <div className="space-y-6" data-testid="messages-page">
          <h1 className="text-3xl font-bold tracking-tight">Messages</h1>
          <LoadingSkeleton variant="list" count={4} />
        </div>
      }
    >
      <MessagesPageContent />
    </Suspense>
  );
}
