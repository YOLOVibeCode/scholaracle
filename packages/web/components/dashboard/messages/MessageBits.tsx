'use client';

import Link from 'next/link';
import type { IMessageSummary, MessageChannel, MessageStatus } from '@scholaracle/contracts';
import { Bell, ChevronRight, Mail, MessageSquare, Smartphone } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import {
  channelLabel,
  childNames,
  dayAndTime,
  didNotArrive,
  failureWords,
  kindLabel,
  messageTime,
  messageTitle,
  statusWords,
  timeOfDay,
  type IStatusWords,
} from '@/lib/messages/messageWords';

const CHANNEL_ICONS = {
  email: Mail,
  sms: MessageSquare,
  push: Smartphone,
  in_app: Bell,
} as const;

/** The icon of a channel, labelled for screen readers ("Email", "Text"). */
export function MessageChannelIcon({
  channel,
  className = 'h-4 w-4',
}: {
  readonly channel: MessageChannel;
  readonly className?: string;
}) {
  const Icon = CHANNEL_ICONS[channel] ?? Bell;
  return (
    <Icon
      className={`shrink-0 text-muted-foreground ${className}`}
      role="img"
      aria-label={channelLabel(channel)}
      data-testid={`channel-icon-${channel}`}
    />
  );
}

const TONE_CLASSES: Readonly<Record<IStatusWords['tone'], string>> = {
  good: 'bg-green-100 text-green-800 dark:bg-green-900/20 dark:text-green-200',
  bad: 'bg-red-100 text-red-800 dark:bg-red-900/20 dark:text-red-200',
  waiting: 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900/20 dark:text-yellow-200',
  neutral: 'bg-blue-100 text-blue-800 dark:bg-blue-900/20 dark:text-blue-200',
};

/** Sent / Delivered / Not sent, coloured by what it means. */
export function MessageStatusBadge({ status }: { readonly status: MessageStatus }) {
  const words = statusWords(status);
  return (
    <Badge
      variant="secondary"
      className={TONE_CLASSES[words.tone]}
      data-testid="message-status"
    >
      {words.label}
    </Badge>
  );
}

/** Why it did not arrive, in plain words; nothing when it did. */
export function MessageFailureReason({
  message,
}: {
  readonly message: Pick<IMessageSummary, 'status' | 'failureReason' | 'channel'>;
}) {
  if (!didNotArrive(message.status)) return null;
  return (
    <span
      className="block break-words text-xs text-red-700 dark:text-red-300"
      data-testid="message-failure"
    >
      {failureWords(message.status, message.failureReason, message.channel)}
    </span>
  );
}

/**
 * One message in a list: channel, what it was, who it was about, when, and how it went.
 * The whole row opens the message.
 */
export function MessageRow({
  message,
  showChildren = true,
  withDay = false,
}: {
  readonly message: IMessageSummary;
  /** Off where every row is about the same child (the child's own page). */
  readonly showChildren?: boolean;
  /** The day as well as the time, for a list without day headings. */
  readonly withDay?: boolean;
}) {
  const names = showChildren ? childNames(message.students) : '';
  const at = messageTime(message);
  return (
    <li>
      <Link
        href={`/dashboard/messages/${encodeURIComponent(message.id)}`}
        className="flex items-start gap-3 rounded-md border p-3 transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        data-testid={`message-row-${message.id}`}
      >
        <span className="mt-0.5">
          <MessageChannelIcon channel={message.channel} />
        </span>
        <span className="min-w-0 flex-1 space-y-1">
          <span className="block truncate text-sm font-medium">{messageTitle(message)}</span>
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            <span>{kindLabel(message.kind)}</span>
            {names && (
              <>
                <span aria-hidden="true">&middot;</span>
                <span data-testid="message-children">{names}</span>
              </>
            )}
            <span aria-hidden="true">&middot;</span>
            <time dateTime={at.toISOString()}>{withDay ? dayAndTime(at) : timeOfDay(at)}</time>
            <MessageStatusBadge status={message.status} />
          </span>
          <MessageFailureReason message={message} />
        </span>
        <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      </Link>
    </li>
  );
}
