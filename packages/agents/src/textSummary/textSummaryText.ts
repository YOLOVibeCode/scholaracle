/**
 * The two texted summaries, each one GSM-7 segment with a short link to its own page:
 *
 * - daily:      "Scholarmancy: Cornelius 5 missing (2 new), Graham 2, Amy 3. scholarmancy.com/s/Ab3xK9pQ2z Reply STOP to opt out."
 * - after sync: "Scholarmancy: Cornelius 2 new missing (5 total). scholarmancy.com/s/Ab3xK9pQ2z Reply STOP to opt out."
 *
 * The brand and the STOP words are written here, so the gate (`ensureBrandSmsBody`) finds
 * both and adds neither. Names are shortened before a child is left out ("+2 more"); a count
 * is never shortened.
 */

import { SCHOLARMANCY_SMS_BRAND, SMS_STOP_SUFFIX } from '@scholaracle/contracts';
import { toGsm7 } from '../sms/gsm7';
import { SMS_SEGMENT_LIMIT, shortenSmsValue } from '../sms/alertSmsTemplates';
import { firstNameOf } from '../text/firstName';

const PREFIX = `${SCHOLARMANCY_SMS_BRAND}: `;
const STOP = ` ${SMS_STOP_SUFFIX}`;

/** A name is not shortened below this ("Chr..."): shorter would not say who. */
const MIN_NAME_LENGTH = 6;

/** One child's line in a summary text. */
export interface ISummaryTextLine {
  readonly name: string;
  /** Everything missing now. */
  readonly missingTotal: number;
  /** How many of those are new. */
  readonly missingNew: number;
}

/**
 * The link as the text shows it: without `https://` ("scholarmancy.com/s/Ab3xK9pQ2z"), which
 * phones still open, so more of the segment is left for the children.
 */
export function smsLinkText(url: string): string {
  return url.trim().replace(/^https?:\/\//i, '');
}

function count(value: number): number {
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

/** The child's first name as a text can carry it. */
function textName(name: string): string {
  return firstNameOf(toGsm7(name), 'Your child');
}

/** Children with something new first; otherwise in the order given (the family's order). */
export function summaryTextOrder<T extends { readonly missingNew: number }>(
  lines: readonly T[]
): T[] {
  return lines
    .map((line, index) => ({ line, index }))
    .sort((a, b) => {
      const aNew = a.line.missingNew > 0 ? 0 : 1;
      const bNew = b.line.missingNew > 0 ? 0 : 1;
      return aNew - bNew || a.index - b.index;
    })
    .map(({ line }) => line);
}

/**
 * Shortens the longest names, one character at a time and never below MIN_NAME_LENGTH, until
 * `render` fits one segment. Null when it does not fit even then.
 */
function fitNames(
  full: readonly string[],
  render: (names: readonly string[]) => string
): string | null {
  const caps = full.map((name) => name.length);
  for (;;) {
    const names = full.map((name, i) => shortenSmsValue(name, caps[i]!));
    const text = render(names);
    if (text.length <= SMS_SEGMENT_LIMIT) return text;
    let longest = -1;
    for (let i = 0; i < caps.length; i += 1) {
      if (caps[i]! > MIN_NAME_LENGTH && (longest < 0 || caps[i]! > caps[longest]!)) longest = i;
    }
    if (longest < 0) return null;
    caps[longest] = caps[longest]! - 1;
  }
}

/**
 * The daily summary: each child with missing or new work, the first with the word
 * "missing", new work in brackets. Children that do not fit are counted ("+2 more"), never
 * cut mid-line. A link that leaves no room for even one child gives a line without names,
 * and one that does not fit at all keeps its `https://` so the gate never cuts it.
 *
 * @param lines - the children to name; those with nothing missing or new are left out
 * @param url - the short link (`ShortLinkService.createShortLink().url`)
 */
export function buildDailySummarySmsBody(lines: readonly ISummaryTextLine[], url: string): string {
  const children = summaryTextOrder(
    lines
      .map((line) => ({
        name: textName(line.name),
        missingTotal: count(line.missingTotal),
        missingNew: count(line.missingNew),
      }))
      .filter((line) => line.missingTotal > 0 || line.missingNew > 0)
  );
  const link = smsLinkText(url);
  const tail = (list: string): string => `${PREFIX}${list}. ${link}${STOP}`;

  for (let shown = children.length; shown >= 1; shown -= 1) {
    const listed = children.slice(0, shown);
    const hidden = children.length - shown;
    const text = fitNames(
      listed.map((child) => child.name),
      (names) => {
        const parts = listed.map((child, i) => {
          const word = i === 0 ? ' missing' : '';
          const fresh = child.missingNew > 0 ? ` (${child.missingNew} new)` : '';
          return `${names[i]} ${child.missingTotal}${word}${fresh}`;
        });
        if (hidden > 0) parts.push(`+${hidden} more`);
        return tail(parts.join(', '));
      }
    );
    if (text !== null) return text;
  }
  const n = children.length;
  const plain = tail(`Missing work for ${n} ${n === 1 ? 'child' : 'children'}`);
  return plain.length <= SMS_SEGMENT_LIMIT
    ? plain
    : `${PREFIX}Missing work for ${n} ${n === 1 ? 'child' : 'children'}. ${url.trim()}${STOP}`;
}

/**
 * The text after a sync that found new missing work for one child: how many are new, and
 * how many are missing in all.
 *
 * @param line - the child; `missingTotal` is raised to `missingNew` if it says less
 * @param url - the short link
 */
export function buildMissingSyncSmsBody(line: ISummaryTextLine, url: string): string {
  const fresh = Math.max(1, count(line.missingNew));
  const total = Math.max(fresh, count(line.missingTotal));
  const link = smsLinkText(url);
  const text = fitNames(
    [textName(line.name)],
    ([name]) => `${PREFIX}${name} ${fresh} new missing (${total} total). ${link}${STOP}`
  );
  return (
    text ??
    `${PREFIX}${shortenSmsValue(textName(line.name), MIN_NAME_LENGTH)} ${fresh} new missing (${total} total). ${url.trim()}${STOP}`
  );
}

/** Why an escalation text goes at once. */
export type EscalationTextReason =
  /** Several items went missing in one sync: "has 4 new missing (6 total)". */
  | { readonly kind: 'many_new' }
  /** Work is still missing after some school days: "has 2 still missing after 2 school days". */
  | { readonly kind: 'still_missing'; readonly schoolDays: number };

/**
 * The text that goes at once for serious missing work, even to a person who keeps their
 * texts for the daily summary:
 *
 *   "Scholarmancy: Cornelius has 4 new missing (6 total). scholarmancy.com/s/Ab3xK9pQ2z Reply STOP to opt out."
 *   "Scholarmancy: Cornelius has 2 still missing after 2 school days (6 total). scholarmancy.com/s/... "
 *
 * @param line - the child; `missingNew` is how many the reason is about (new, or still missing)
 */
export function buildEscalationSmsBody(
  line: ISummaryTextLine,
  url: string,
  reason: EscalationTextReason = { kind: 'many_new' }
): string {
  const about = Math.max(1, count(line.missingNew));
  const total = Math.max(about, count(line.missingTotal));
  const link = smsLinkText(url);
  const what =
    reason.kind === 'many_new'
      ? `${about} new missing`
      : `${about} still missing after ${Math.max(1, count(reason.schoolDays))} school days`;
  const text = fitNames(
    [textName(line.name)],
    ([name]) => `${PREFIX}${name} has ${what} (${total} total). ${link}${STOP}`
  );
  return (
    text ??
    `${PREFIX}${shortenSmsValue(textName(line.name), MIN_NAME_LENGTH)} has ${what} (${total} total). ${url.trim()}${STOP}`
  );
}
