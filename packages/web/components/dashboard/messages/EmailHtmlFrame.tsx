'use client';

/**
 * What the email's own document starts with, ahead of its HTML:
 * - a policy that loads nothing but images and inline styles (no scripts, fonts, frames,
 *   forms or connections, even if the server's sanitizer missed one);
 * - the phone's width, and images no wider than the frame, so a 600 px email table scrolls
 *   inside the frame instead of making the page wider than the screen.
 */
const EMAIL_HEAD =
  '<!doctype html><html><head><meta charset="utf-8">' +
  `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src https: data:; style-src 'unsafe-inline'">` +
  '<meta name="viewport" content="width=device-width, initial-scale=1">' +
  '<style>body{margin:0;padding:8px;overflow-wrap:anywhere}img{max-width:100%;height:auto}</style>' +
  '</head><body>';

/** The document the frame shows: the email's HTML after the head above. */
export function emailSrcDoc(html: string): string {
  return `${EMAIL_HEAD}${html}</body></html>`;
}

/**
 * An email as it was sent, shown in a sandboxed frame. `sandbox=""` takes away everything:
 * no scripts, no same origin (so it cannot read this page or its sign-in), no forms, no
 * pop-ups and no navigating this page. The HTML has already been sanitized by the API; this
 * is the second wall. The frame has a fixed height and scrolls inside: a sandbox with no
 * same origin cannot be measured from here.
 */
export function EmailHtmlFrame({ html, title }: { readonly html: string; readonly title: string }) {
  return (
    <iframe
      sandbox=""
      srcDoc={emailSrcDoc(html)}
      title={title}
      referrerPolicy="no-referrer"
      loading="lazy"
      className="block h-[70vh] min-h-[24rem] w-full rounded-md border bg-white"
      data-testid="message-email-frame"
    />
  );
}
