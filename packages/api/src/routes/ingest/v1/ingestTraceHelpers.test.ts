import { parseFailureContext } from './ingestTraceHelpers';

describe('parseFailureContext', () => {
  it('returns nothing for a missing or non-object context', () => {
    expect(parseFailureContext(undefined)).toBeUndefined();
    expect(parseFailureContext('text')).toBeUndefined();
    expect(parseFailureContext(['a'])).toBeUndefined();
    expect(parseFailureContext({})).toBeUndefined();
  });

  it('keeps short plain values and turns numbers and booleans into text', () => {
    expect(parseFailureContext({ lastPhase: 'extracting', opCount: 0, signedIn: true })).toEqual({
      lastPhase: 'extracting',
      opCount: '0',
      signedIn: 'true',
    });
  });

  it('drops odd keys and values that are not plain', () => {
    expect(
      parseFailureContext({ 'has space': 'x', '1st': 'x', ok: 'y', obj: { a: 1 }, list: [1] })
    ).toEqual({
      ok: 'y',
    });
  });

  it('strips a web address’s query and fragment', () => {
    expect(parseFailureContext({ url: 'https://h.example.test/a/b?token=xyz#frag' })).toEqual({
      url: 'https://h.example.test/a/b',
    });
  });

  it('blanks email addresses and long digit runs, and caps length and key count', () => {
    const many = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`k${i}`, 'v']));
    expect(Object.keys(parseFailureContext(many) ?? {})).toHaveLength(16);
    expect(parseFailureContext({ n: 'a@b.example and 12345678' })).toEqual({
      n: '<email> and <digits>',
    });
    expect(parseFailureContext({ long: 'x'.repeat(500) })?.['long']).toHaveLength(160);
  });
});
