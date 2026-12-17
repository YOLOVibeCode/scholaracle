import { studentNamesEqual, studentNamesMatch } from './studentNameMatch';

describe('studentNamesMatch', () => {
  it('accepts a shorter form on either side', () => {
    expect(studentNamesMatch('Casey', 'Casey Owner')).toBe(true);
    expect(studentNamesMatch('Casey Owner', 'Casey')).toBe(true);
    expect(studentNamesMatch('Chris Owner', 'Christopher J. Owner')).toBe(true);
  });

  it('ignores case, spacing, order and punctuation', () => {
    expect(studentNamesMatch('casey  owner', 'OWNER, CASEY M.')).toBe(true);
  });

  it('does not match a name that only sits inside another word', () => {
    expect(studentNamesMatch('Ann', 'Hannah Example')).toBe(false);
    expect(studentNamesMatch('Ben', 'Ruben Example')).toBe(false);
  });

  it('does not match a different child with the same family name', () => {
    expect(studentNamesMatch('Ann Example', 'Ben Example')).toBe(false);
  });

  it('never matches an empty name', () => {
    expect(studentNamesMatch('', 'Ann Example')).toBe(false);
    expect(studentNamesMatch('Ann Example', '  ')).toBe(false);
  });
});

describe('studentNamesEqual', () => {
  it('compares whole names', () => {
    expect(studentNamesEqual('ann  example', 'Ann Example')).toBe(true);
    expect(studentNamesEqual('Ann', 'Ann Example')).toBe(false);
    expect(studentNamesEqual('', '')).toBe(false);
  });
});
