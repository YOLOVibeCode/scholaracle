'use client';

import { useCallback, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ArrowLeft, RefreshCw } from 'lucide-react';
import type { IMessageDetail } from '@scholaracle/contracts';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { ErrorDisplay, LoadingSkeleton } from '@/components/common';
import {
  MessageChannelIcon,
  MessageFailureReason,
  MessageStatusBadge,
} from '@/components/dashboard/messages/MessageBits';
import { MessageDetailBody } from '@/components/dashboard/messages/MessageDetailBody';
import { emailHistoryApi } from '@/lib/api/email-history';
import { messagesApi } from '@/lib/api/messages';
import { useAsyncData } from '@/lib/hooks';
import {
  channelLabel,
  childBoardHref,
  childNames,
  fullTime,
  kindLabel,
  messageTime,
  messageTitle,
} from '@/lib/messages/messageWords';

/** "Email it to me again": the API sends it to the address on the caller's account now. */
function ResendEmail({ messageId }: { readonly messageId: string }) {
  const [state, setState] = useState<'idle' | 'sending' | 'sent' | 'failed'>('idle');
  const resend = async (): Promise<void> => {
    setState('sending');
    try {
      const res = await emailHistoryApi.resend(messageId);
      setState(res.success ? 'sent' : 'failed');
    } catch {
      setState('failed');
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button
        variant="outline"
        size="sm"
        onClick={() => void resend()}
        disabled={state === 'sending' || state === 'sent'}
        data-testid="button-resend-email"
      >
        <RefreshCw className={`mr-2 h-4 w-4 ${state === 'sending' ? 'animate-spin' : ''}`} />
        Email it to me again
      </Button>
      {state === 'sent' && (
        <p className="text-sm text-green-700 dark:text-green-400" role="status">
          Sent again to the email address on your account.
        </p>
      )}
      {state === 'failed' && (
        <p className="text-sm text-destructive" role="alert">
          It could not be sent again. Try once more later.
        </p>
      )}
    </div>
  );
}

function MessageHeader({ message }: { readonly message: IMessageDetail }) {
  const names = childNames(message.students);
  const at = messageTime(message);
  return (
    <header className="space-y-3" data-testid="message-header">
      <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
        <MessageChannelIcon channel={message.channel} />
        <span data-testid="message-channel">{channelLabel(message.channel)}</span>
        <span aria-hidden="true">&middot;</span>
        <span data-testid="message-kind">{kindLabel(message.kind)}</span>
      </div>
      <h1 className="break-words text-2xl font-bold tracking-tight">{messageTitle(message)}</h1>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
        {names && (
          <>
            <dt className="text-muted-foreground">About</dt>
            <dd data-testid="message-children">{names}</dd>
          </>
        )}
        <dt className="text-muted-foreground">{message.sentAt ? 'Sent' : 'When'}</dt>
        <dd>
          <time dateTime={at.toISOString()}>{fullTime(at)}</time>
        </dd>
        {message.to && (
          <>
            <dt className="text-muted-foreground">To</dt>
            <dd className="break-all">{message.to}</dd>
          </>
        )}
        <dt className="text-muted-foreground">Status</dt>
        <dd className="space-y-1">
          <MessageStatusBadge status={message.status} />
          <MessageFailureReason message={message} />
        </dd>
      </dl>
      {/* A summary's detail below has each child's board link with what is missing. */}
      {message.students.length > 0 && !message.summary && (
        <div className="flex flex-wrap gap-2" data-testid="message-board-links">
          {message.students.map((child) => (
            <Button key={child.id} asChild variant="outline" size="sm">
              <Link href={childBoardHref(child.id)} data-testid={`link-board-${child.id}`}>
                Open {child.firstName}&apos;s board
              </Link>
            </Button>
          ))}
        </div>
      )}
    </header>
  );
}

/**
 * One message: what it was, who it was about, when and how it went, then the message as it
 * was sent. The landing page of the links in texted summaries.
 */
export default function MessagePage() {
  const params = useParams<{ id: string }>();
  const id = typeof params?.id === 'string' ? params.id : '';
  const fetchMessage = useCallback(async () => (await messagesApi.get(id)).data, [id]);
  const { data: message, isLoading, error, errorInfo, retry } = useAsyncData(fetchMessage);
  const isNotFound = errorInfo?.status === 404;

  return (
    <div className="space-y-6" data-testid="message-page">
      <Link
        href="/dashboard/messages"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:underline"
        data-testid="link-all-messages"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        All messages
      </Link>

      {isLoading && !message ? (
        <LoadingSkeleton variant="card" />
      ) : isNotFound ? (
        <Card data-testid="message-not-found">
          <CardContent className="space-y-2">
            <h1 className="text-xl font-semibold">This message was not found</h1>
            <p className="text-sm text-muted-foreground">
              It may be more than a year old, or it was sent to someone else. Each adult sees only
              the messages sent to them.
            </p>
          </CardContent>
        </Card>
      ) : error ? (
        <ErrorDisplay
          error={error}
          title="This message could not be loaded"
          onRetry={retry}
          requestId={errorInfo?.requestId}
        />
      ) : message ? (
        <>
          <MessageHeader message={message} />
          <MessageDetailBody message={message} />
          {/* A sign-in link is not sent again: by now it has expired. */}
          {message.channel === 'email' &&
            message.kind !== 'sign_in' &&
            (message.html || message.content.trim()) && <ResendEmail messageId={message.id} />}
        </>
      ) : null}
    </div>
  );
}
