import {
  SHORT_LINK_CODE_ALPHABET,
  SHORT_LINK_CODE_LENGTH,
  SHORT_LINK_KINDS,
  isShortLinkCode,
  isShortLinkKind,
  isShortLinkTargetPath,
} from './shortLinks';

describe('short link contracts', () => {
  it('codes are 10 base62 characters', () => {
    expect(SHORT_LINK_CODE_LENGTH).toBe(10);
    expect(SHORT_LINK_CODE_ALPHABET).toHaveLength(62);
    expect(new Set(SHORT_LINK_CODE_ALPHABET).size).toBe(62);
    expect(isShortLinkCode('Ab3xK9pQ2z')).toBe(true);
    expect(isShortLinkCode('Ab3xK9pQ2')).toBe(false);
    expect(isShortLinkCode('Ab3xK9pQ2zz')).toBe(false);
    expect(isShortLinkCode('Ab3xK9pQ2-')).toBe(false);
    expect(isShortLinkCode('Ab3xK9pQ2_')).toBe(false);
    expect(isShortLinkCode('../../x/yz')).toBe(false);
    expect(isShortLinkCode(undefined)).toBe(false);
  });

  it('knows its kinds', () => {
    for (const kind of SHORT_LINK_KINDS) expect(isShortLinkKind(kind)).toBe(true);
    expect(isShortLinkKind('newsletter')).toBe(false);
    expect(isShortLinkKind(7)).toBe(false);
  });

  it('a target is a safe path on this site', () => {
    expect(
      isShortLinkTargetPath('/dashboard/students/abc?board=needs_attention#action-board')
    ).toBe(true);
    expect(isShortLinkTargetPath('https://evil.example')).toBe(false);
    expect(isShortLinkTargetPath('//evil.example')).toBe(false);
    expect(isShortLinkTargetPath('javascript:alert(1)')).toBe(false);
    expect(isShortLinkTargetPath('/\\evil.example')).toBe(false);
  });

  it('a target is never another short link', () => {
    expect(isShortLinkTargetPath('/s/Ab3xK9pQ2z')).toBe(false);
    expect(isShortLinkTargetPath('/s')).toBe(false);
    expect(isShortLinkTargetPath('/s?code=1')).toBe(false);
    expect(isShortLinkTargetPath('/settings')).toBe(true);
    expect(isShortLinkTargetPath('/sms')).toBe(true);
  });
});
