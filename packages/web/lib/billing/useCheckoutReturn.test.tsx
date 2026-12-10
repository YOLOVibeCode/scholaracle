/**
 * The buyer's return from the store: what the page concludes from the API's answers.
 * @jest-environment jsdom
 */
import { act, renderHook } from '@testing-library/react';
import { billingApi } from '@/lib/api/billing';
import {
  CHECKOUT_MAX_POLLS,
  CHECKOUT_NOT_PAID_AFTER,
  CHECKOUT_POLL_MS,
  isCheckoutUnsettled,
  useCheckoutReturn,
} from './useCheckoutReturn';

jest.mock('@/lib/api/billing');

const getCheckoutState = billingApi.getCheckoutState as jest.Mock;

/** Lets the pending answer land, then runs the next timer, `times` times over. */
async function poll(times: number): Promise<void> {
  for (let i = 0; i < times; i += 1) {
    await act(async () => {
      await jest.advanceTimersByTimeAsync(CHECKOUT_POLL_MS);
    });
  }
}

async function settle(): Promise<void> {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(0);
  });
}

describe('useCheckoutReturn', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('asks nothing for a visitor who did not come from a checkout', async () => {
    const onActive = jest.fn();
    const { result } = renderHook(() => useCheckoutReturn(false, onActive));
    await poll(3);

    expect(result.current).toBe('idle');
    expect(getCheckoutState).not.toHaveBeenCalled();
    expect(onActive).not.toHaveBeenCalled();
  });

  it('follows a payment from received to active, and reports active once', async () => {
    getCheckoutState
      .mockResolvedValueOnce('none')
      .mockResolvedValueOnce('confirming')
      .mockResolvedValueOnce('confirming')
      .mockResolvedValue('active');
    const onActive = jest.fn();
    const { result } = renderHook(() => useCheckoutReturn(true, onActive));

    expect(result.current).toBe('checking');
    await settle();
    expect(result.current).toBe('checking');
    await poll(1);
    expect(result.current).toBe('confirming');
    await poll(2);
    expect(result.current).toBe('active');
    expect(onActive).toHaveBeenCalledTimes(1);

    await poll(5);
    expect(getCheckoutState).toHaveBeenCalledTimes(4);
    expect(onActive).toHaveBeenCalledTimes(1);
  });

  it('does not call a buyer unpaid on the first "no payment": the payment may still be on its way', async () => {
    getCheckoutState.mockResolvedValue('none');
    const { result } = renderHook(() => useCheckoutReturn(true, jest.fn()));

    await settle();
    await poll(CHECKOUT_NOT_PAID_AFTER - 2);
    expect(result.current).toBe('checking');

    await poll(1);
    expect(result.current).toBe('not_paid');
  });

  it('keeps asking after "no payment", and follows a payment that turns up late', async () => {
    getCheckoutState.mockResolvedValue('none');
    const onActive = jest.fn();
    const { result } = renderHook(() => useCheckoutReturn(true, onActive));
    await settle();
    await poll(CHECKOUT_NOT_PAID_AFTER);
    expect(result.current).toBe('not_paid');

    getCheckoutState.mockResolvedValue('confirming');
    await poll(1);
    expect(result.current).toBe('confirming');

    getCheckoutState.mockResolvedValue('active');
    await poll(1);
    expect(result.current).toBe('active');
    expect(onActive).toHaveBeenCalledTimes(1);
  });

  it('never goes back to "no payment" once the store has seen one', async () => {
    getCheckoutState.mockResolvedValueOnce('confirming').mockResolvedValue('none');
    const { result } = renderHook(() => useCheckoutReturn(true, jest.fn()));
    await settle();
    await poll(CHECKOUT_NOT_PAID_AFTER + 2);

    expect(result.current).toBe('confirming');
  });

  it('stops after the last question and says the plan is slow when the payment was seen', async () => {
    getCheckoutState.mockResolvedValue('confirming');
    const { result } = renderHook(() => useCheckoutReturn(true, jest.fn()));
    await settle();
    await poll(CHECKOUT_MAX_POLLS + 5);

    expect(result.current).toBe('slow');
    expect(getCheckoutState).toHaveBeenCalledTimes(CHECKOUT_MAX_POLLS);
  });

  it('says it could not check when no question got an answer', async () => {
    getCheckoutState.mockResolvedValue('unknown');
    const { result } = renderHook(() => useCheckoutReturn(true, jest.fn()));
    await settle();
    await poll(CHECKOUT_NOT_PAID_AFTER + 1);
    expect(result.current).toBe('checking');

    await poll(CHECKOUT_MAX_POLLS);
    expect(result.current).toBe('unreachable');
    expect(getCheckoutState).toHaveBeenCalledTimes(CHECKOUT_MAX_POLLS);
  });

  it('stops asking when the page is left', async () => {
    getCheckoutState.mockResolvedValue('none');
    const { unmount } = renderHook(() => useCheckoutReturn(true, jest.fn()));
    await settle();
    unmount();
    await poll(4);

    expect(getCheckoutState).toHaveBeenCalledTimes(1);
  });

  it('withholds a second purchase while a payment may be on its way', () => {
    expect(isCheckoutUnsettled('checking')).toBe(true);
    expect(isCheckoutUnsettled('confirming')).toBe(true);
    expect(isCheckoutUnsettled('slow')).toBe(true);
    expect(isCheckoutUnsettled('unreachable')).toBe(true);
    expect(isCheckoutUnsettled('idle')).toBe(false);
    expect(isCheckoutUnsettled('not_paid')).toBe(false);
    expect(isCheckoutUnsettled('active')).toBe(false);
  });
});
