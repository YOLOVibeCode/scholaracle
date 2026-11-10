import { firstNameOf } from './firstName';

describe('firstNameOf', () => {
  it('takes the first token, trimmed', () => {
    expect(firstNameOf('Graham Voss')).toBe('Graham');
    expect(firstNameOf('  Amy  Marie Smith ')).toBe('Amy');
    expect(firstNameOf('Cher')).toBe('Cher');
  });

  it('falls back when the name is blank', () => {
    expect(firstNameOf('')).toBe('');
    expect(firstNameOf('   ')).toBe('');
    expect(firstNameOf('', 'Your student')).toBe('Your student');
    expect(firstNameOf('\t', 'there')).toBe('there');
  });
});
