'use client';

import { usePathname } from 'next/navigation';
import Script from 'next/script';

import {
  COUNTER_BEFORE_SEND,
  COUNTER_DOMAINS,
  COUNTER_SCRIPT_SRC,
  COUNTER_WEBSITE_ID,
  counterBeforeSend,
  isCountedPath,
} from '@/lib/visitor-counter';

// The tracker looks this function up by name before each send.
if (typeof window !== 'undefined') {
  (window as unknown as Record<string, unknown>)[COUNTER_BEFORE_SEND] = counterBeforeSend;
}

/**
 * Loads the visitor counter on the public pages only (see lib/visitor-counter).
 * Mounted once in the root layout.
 */
export function VisitorCounter(): React.ReactElement | null {
  const pathname = usePathname();
  if (!isCountedPath(pathname)) return null;
  return (
    <Script
      src={COUNTER_SCRIPT_SRC}
      data-website-id={COUNTER_WEBSITE_ID}
      data-domains={COUNTER_DOMAINS}
      data-before-send={COUNTER_BEFORE_SEND}
      data-testid="script-visitor-counter"
      strategy="afterInteractive"
    />
  );
}
