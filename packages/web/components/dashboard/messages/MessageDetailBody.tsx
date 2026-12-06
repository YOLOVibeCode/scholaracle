'use client';

import type { IMessageDetail } from '@scholaracle/contracts';
import { EmailHtmlFrame } from './EmailHtmlFrame';
import { TextSummaryBlock } from './TextSummaryBlock';
import { kindLabel } from '@/lib/messages/messageWords';

/** The message exactly as it went out: an email's HTML in its frame, or the text. */
export function MessageAsSent({ message }: { readonly message: IMessageDetail }) {
  if (message.channel === 'email' && message.html) {
    return (
      <EmailHtmlFrame
        html={message.html}
        title={`The email as it was sent: ${message.subject ?? kindLabel(message.kind)}`}
      />
    );
  }
  const text = message.content.trim();
  return (
    <div className="rounded-md border bg-muted/30 p-4" data-testid="message-text">
      {text ? (
        <p className="whitespace-pre-wrap break-words text-sm">{message.content}</p>
      ) : (
        <p className="text-sm text-muted-foreground">The text of this message was not kept.</p>
      )}
    </div>
  );
}

/**
 * The body of a message's page, by what the message is.
 *
 * Every kind shows the message as it was sent. A texted summary (`text_summary`,
 * `missing_summary`) whose record kept its detail shows that first: what is missing for each
 * child, new work marked, and the way to the child's board. That is where its short link lands.
 */
export function MessageDetailBody({ message }: { readonly message: IMessageDetail }) {
  switch (message.kind) {
    case 'text_summary':
    case 'missing_summary':
      if (message.summary) {
        return (
          <div className="space-y-6">
            <TextSummaryBlock summary={message.summary} />
            <div className="space-y-2">
              <h2 className="text-sm font-medium text-muted-foreground">
                The {message.channel === 'email' ? 'email' : 'text'} as it was sent
              </h2>
              <MessageAsSent message={message} />
            </div>
          </div>
        );
      }
      return <MessageAsSent message={message} />;
    default:
      return <MessageAsSent message={message} />;
  }
}
