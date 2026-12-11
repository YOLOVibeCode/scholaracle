import { ensureBrandSmsBody } from '../sms/ensureBrandPrefix';
import { isGsm7 } from '../sms/gsm7';
import { SMS_SEGMENT_LIMIT } from '../sms/alertSmsTemplates';
import {
  buildDailySummarySmsBody,
  buildEscalationSmsBody,
  buildMissingSyncSmsBody,
  smsLinkText,
  summaryTextOrder,
  type ISummaryTextLine,
} from './textSummaryText';

const LINK = 'https://scholarmancy.com/s/Ab3xK9pQ2z';
const TAIL = 'scholarmancy.com/s/Ab3xK9pQ2z Reply STOP to opt out.';

function expectOneSegment(body: string): void {
  expect(body.length).toBeLessThanOrEqual(SMS_SEGMENT_LIMIT);
  expect(isGsm7(body)).toBe(true);
  // The gate adds neither the brand nor the STOP words again, and cuts nothing.
  expect(ensureBrandSmsBody(body)).toBe(body);
}

const line = (name: string, missingTotal: number, missingNew = 0): ISummaryTextLine => ({
  name,
  missingTotal,
  missingNew,
});

describe('the daily text summary', () => {
  it('reads as the owner wrote it', () => {
    const body = buildDailySummarySmsBody(
      [line('Cornelius Example', 5, 2), line('Graham Example', 2), line('Amy Example', 3)],
      LINK
    );

    expect(body).toBe(`Scholarmancy: Cornelius 5 missing (2 new), Graham 2, Amy 3. ${TAIL}`);
    expectOneSegment(body);
  });

  it('names children with new work first, the rest in the family’s order', () => {
    const body = buildDailySummarySmsBody(
      [line('Nell', 2), line('Otto', 4, 1), line('Pia', 1)],
      LINK
    );

    expect(body).toBe(`Scholarmancy: Otto 4 missing (1 new), Nell 2, Pia 1. ${TAIL}`);
  });

  it('leaves out a child with nothing missing and nothing new', () => {
    const body = buildDailySummarySmsBody([line('Nell', 0), line('Otto', 3)], LINK);
    expect(body).toBe(`Scholarmancy: Otto 3 missing. ${TAIL}`);
  });

  it.each([1, 2, 3, 4, 5])('fits one segment with %i children, long names and big counts', (n) => {
    const names = [
      'Maximiliano-Alejandro Testperson',
      'Bartholomew Testperson',
      'Christabella Testperson',
      'Wilhelmina Testperson',
      'Constantine Testperson',
    ];
    const lines = names.slice(0, n).map((name, i) => line(name, 40 + i, i % 2 === 0 ? 12 : 0));

    const body = buildDailySummarySmsBody(lines, LINK);

    expectOneSegment(body);
    expect(body.startsWith('Scholarmancy: ')).toBe(true);
    expect(body.endsWith(TAIL)).toBe(true);
    // Every count that is shown is whole; a child who did not fit is counted.
    const shown = body.match(/ \d+( missing)?( \(\d+ new\))?(,|\.)/g) ?? [];
    const more = Number(/\+(\d+) more/.exec(body)?.[1] ?? '0');
    expect(shown.length + more).toBe(n);
  });

  it('fits five children with ordinary names without leaving anyone out', () => {
    const body = buildDailySummarySmsBody(
      [
        line('Cornelius', 5, 2),
        line('Graham', 2),
        line('Amy', 3),
        line('Rosalind', 1, 1),
        line('Theo', 7),
      ],
      LINK
    );

    expectOneSegment(body);
    expect(body).not.toContain('more');
    expect(body).toContain('Cornelius 5 missing (2 new)');
  });

  it('shortens long names before it leaves a child out', () => {
    const body = buildDailySummarySmsBody(
      [
        line('Maximiliano', 5, 2),
        line('Bartholomew', 2, 1),
        line('Christabella', 3, 1),
        line('Wilhelmina', 4, 1),
        line('Constantine', 6),
      ],
      LINK
    );

    expectOneSegment(body);
    expect(body).toContain('...');
  });

  it('counts the children that do not fit', () => {
    const lines = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L'].map((c) =>
      line(`${c}xxxxxxxxxx`, 99, 99)
    );

    const body = buildDailySummarySmsBody(lines, LINK);

    expectOneSegment(body);
    expect(body).toMatch(/, \+\d+ more\. /);
  });

  it('writes names in plain GSM-7', () => {
    const body = buildDailySummarySmsBody([line('Zoë', 1), line('José', 2, 1)], LINK);
    expect(body).toBe(`Scholarmancy: Jose 2 missing (1 new), Zoe 1. ${TAIL}`);
    expectOneSegment(body);
  });

  it('keeps the link whole on a long web origin', () => {
    const url =
      'https://scholaracle-web-production-environment-preview.up.railway.app/s/Ab3xK9pQ2z';
    const body = buildDailySummarySmsBody(
      [line('Cornelius', 5, 2), line('Graham', 2), line('Amy', 3)],
      url
    );
    expect(body).toContain(smsLinkText(url));
    expect(ensureBrandSmsBody(body)).toBe(body);
  });
});

describe('the text after a sync', () => {
  it('reads as the owner wrote it', () => {
    const body = buildMissingSyncSmsBody(line('Cornelius Example', 5, 2), LINK);
    expect(body).toBe(`Scholarmancy: Cornelius 2 new missing (5 total). ${TAIL}`);
    expectOneSegment(body);
  });

  it('never says fewer in total than are new', () => {
    expect(buildMissingSyncSmsBody(line('Amy', 1, 3), LINK)).toBe(
      `Scholarmancy: Amy 3 new missing (3 total). ${TAIL}`
    );
  });

  it('fits a very long name', () => {
    const body = buildMissingSyncSmsBody(
      line('Maximiliano-Alejandro-Bartholomew-Constantine-Wilhelm', 120, 45),
      'https://uat.scholarmancy.com/s/Ab3xK9pQ2z'
    );
    expectOneSegment(body);
    expect(body).toContain('45 new missing (120 total)');
  });
});

describe('summaryTextOrder', () => {
  it('is stable for children with nothing new', () => {
    expect(
      summaryTextOrder([line('A', 1), line('B', 1, 1), line('C', 1)]).map((l) => l.name)
    ).toEqual(['B', 'A', 'C']);
  });
});

describe('buildEscalationSmsBody', () => {
  it('says how many are new and how many in all, in one segment the gate leaves alone', () => {
    const body = buildEscalationSmsBody(
      { name: 'Cornelius Example', missingTotal: 6, missingNew: 4 },
      LINK
    );

    expect(body).toBe(`Scholarmancy: Cornelius has 4 new missing (6 total). ${TAIL}`);
    expectOneSegment(body);
  });

  it('says it is still missing, not new, for the school-day rule', () => {
    const body = buildEscalationSmsBody(
      { name: 'Cornelius Example', missingTotal: 5, missingNew: 2 },
      LINK,
      { kind: 'still_missing', schoolDays: 2 }
    );

    expect(body).toBe(
      `Scholarmancy: Cornelius has 2 still missing after 2 school days (5 total). ${TAIL}`
    );
    expectOneSegment(body);
  });

  it('shortens a long name before a count', () => {
    const body = buildEscalationSmsBody(
      { name: 'Bartholomew-Maximilian Example', missingTotal: 12, missingNew: 11 },
      LINK,
      { kind: 'still_missing', schoolDays: 2 }
    );

    expect(body).toContain('11 still missing after 2 school days (12 total)');
    expectOneSegment(body);
  });
});
