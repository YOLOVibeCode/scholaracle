import { formatDataAge } from './formatDataAge';

describe('formatDataAge', () => {
  const now = Date.parse('2026-11-28T18:00:00.000Z');

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(now);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('names empty and recent stamps', () => {
    expect(formatDataAge(undefined)).toBe('Never synced');
    expect(formatDataAge('2026-11-28T17:59:00.000Z')).toBe('Just now');
    expect(formatDataAge('2026-11-28T16:00:00.000Z')).toBe('2h ago');
    expect(formatDataAge('2026-11-25T18:00:00.000Z')).toBe('3d ago');
  });
});
