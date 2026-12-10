/**
 * Leaving for the store renews the sign-in first, and always leaves.
 */
import { apiClient } from '@/lib/api/client';
import { LEAVE_FOR_STORE_WAIT_MS, leaveForStore } from './leaveForStore';

describe('leaveForStore', () => {
  const storeUrl = 'https://store.example/buy/shop/starter-monthly?sig=abc';
  let renewSession: jest.SpyInstance;
  let steps: string[];
  const go = (to: string): void => {
    steps.push(`go:${to}`);
  };

  beforeEach(() => {
    steps = [];
    renewSession = jest.spyOn(apiClient, 'renewSession').mockImplementation(async () => {
      steps.push('renew');
      return true;
    });
  });

  afterEach(() => {
    renewSession.mockRestore();
    jest.useRealTimers();
  });

  it('renews the sign-in, then leaves', async () => {
    await leaveForStore(storeUrl, go);

    expect(steps).toEqual(['renew', `go:${storeUrl}`]);
  });

  it('leaves when the renewal is refused', async () => {
    renewSession.mockResolvedValue(false);

    await leaveForStore(storeUrl, go);

    expect(steps).toEqual([`go:${storeUrl}`]);
  });

  it('leaves when the renewal throws', async () => {
    renewSession.mockRejectedValue(new Error('boom'));

    await leaveForStore(storeUrl, go);

    expect(steps).toEqual([`go:${storeUrl}`]);
  });

  it('stops waiting for a renewal that does not answer', async () => {
    jest.useFakeTimers();
    renewSession.mockReturnValue(new Promise<boolean>(() => undefined));

    const leaving = leaveForStore(storeUrl, go);
    await jest.advanceTimersByTimeAsync(LEAVE_FOR_STORE_WAIT_MS - 1);
    expect(steps).toEqual([]);
    await jest.advanceTimersByTimeAsync(1);
    await leaving;

    expect(steps).toEqual([`go:${storeUrl}`]);
  });
});
