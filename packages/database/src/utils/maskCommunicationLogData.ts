import { maskPiiDeep } from '@scholaracle/contracts';
import type { ICommunicationLogData } from '../models/CommunicationLog';

/**
 * A one-time sign-in or invitation token in a link (`/magic?token=…`, `/login?magic=…`), also
 * inside HTML (`&amp;token=…`). A message row is kept for a year and shown back in the
 * history, so the token is never stored: the link stays recognisable, and dead.
 */
const LINK_TOKEN = /((?:[?&]|&amp;)(?:token|magic)=)[^&#"'\s<>]+/gi;

/**
 * A short personal link (`…/s/<code>`, SHORT_LINK_CODE_LENGTH letters and digits). Its first
 * tap within a day signs its recipient in, so its code is no more kept than a token is.
 */
const SHORT_LINK_CODE = /(\/s\/)[0-9A-Za-z]{10}(?![0-9A-Za-z])/g;

export function redactLinkTokens(text: string): string {
  return text.replace(LINK_TOKEN, '$1redacted').replace(SHORT_LINK_CODE, '$1redacted');
}

/** Apply PII masking before persisting a communication log, and drop link tokens. */
export function maskCommunicationLogData(data: ICommunicationLogData): ICommunicationLogData {
  const masked = maskPiiDeep(data) as ICommunicationLogData;
  return {
    ...masked,
    // `content` is required, but a caller that skipped the types must not break the write.
    content: typeof masked.content === 'string' ? redactLinkTokens(masked.content) : masked.content,
    ...(masked.subject !== undefined ? { subject: redactLinkTokens(masked.subject) } : {}),
    ...(masked.htmlContent !== undefined
      ? { htmlContent: redactLinkTokens(masked.htmlContent) }
      : {}),
  };
}
