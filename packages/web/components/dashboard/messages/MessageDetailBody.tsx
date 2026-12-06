'use client';

import type { IMessageDetail } from '@scholaracle/contracts';
import { EmailHtmlFrame } from './EmailHtmlFrame';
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
 * Every kind shows the message as it was sent today. A texted summary's link lands on this
 * page, so a later change adds a structured block for `text_summary` and `missing_summary`
 * (what is missing, per child) as its own case here, above or instead of the text. Nothing
 * else on the page needs to change for that.
 */
export function MessageDetailBody({ message }: { readonly message: IMessageDetail }) {
  switch (message.kind) {
    // case 'text_summary':
    // case 'missing_summary':
    //   return <SummaryBlock message={message} />;
    default:
      return <MessageAsSent message={message} />;
  }
}
