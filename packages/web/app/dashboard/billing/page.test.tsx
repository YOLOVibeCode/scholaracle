/**
 * Billing page: plan overview layout, the paid plan switch flow, and a buyer's return
 * from the store.
 * @jest-environment jsdom
 */
import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import BillingPage from './page';
import { billingApi } from '@/lib/api/billing';
import { ApiClientError } from '@/lib/api/client';
import { leaveForStore } from '@/lib/billing/leaveForStore';

jest.mock('@/lib/api/billing');
jest.mock('@/lib/billing/leaveForStore', () => ({
  leaveForStore: jest.fn().mockResolvedValue(undefined),
}));
/** The page's query string; a test sets `checkout` to stand for a return from the store. */
let mockQuery: Record<string, string> = {};
jest.mock('next/navigation', () => ({
  useSearchParams: () => ({
    get: (key: string) => mockQuery[key] ?? null,
    toString: () => '',
  }),
}));
jest.mock('@/components/billing/UpgradePlanPicker', () => ({
  UpgradePlanPicker: ({
    mode,
    onCheckout,
    onSwitchRequest,
  }: {
    mode: string;
    onCheckout?: (plan: string, cycle: string) => void;
    onSwitchRequest?: (plan: string, cycle: string) => void;
  }) => (
    <div data-testid="upgrade-plan-picker-mock" data-mode={mode}>
      <button
        type="button"
        data-testid="mock-checkout"
        onClick={() => onCheckout?.('family', 'monthly')}
      >
        buy
      </button>
      <button
        type="button"
        data-testid="mock-request-switch"
        onClick={() => onSwitchRequest?.('premium', 'monthly')}
      >
        switch
      </button>
    </div>
  ),
}));
jest.mock('@/components/billing/ChangePlanConfirmDialog', () => ({
  ChangePlanConfirmDialog: ({
    onConfirm,
    onOpenChange,
    isSubmitting,
    error,
  }: {
    onConfirm: () => void;
    onOpenChange: (open: boolean) => void;
    isSubmitting: boolean;
    error?: string | null;
  }) => (
    <div data-testid="confirm-dialog-mock" data-submitting={String(isSubmitting)}>
      <span data-testid="mock-dialog-error">{error ?? ''}</span>
      <button type="button" data-testid="mock-confirm" onClick={onConfirm}>
        confirm
      </button>
      <button type="button" data-testid="mock-dismiss" onClick={() => onOpenChange(false)}>
        dismiss
      </button>
    </div>
  ),
}));

const familySubscription = {
  plan: 'family',
  status: 'active',
  effectivePlan: 'family',
  billingCycle: 'monthly',
  featureLines: ['5 students', 'SMS alerts'],
  canChangePlan: true,
};

function mockSubscription(subscription: Record<string, unknown>) {
  (billingApi.getSubscription as jest.Mock).mockResolvedValue(subscription);
}

async function openSwitchDialog() {
  render(<BillingPage />);
  await waitFor(() => expect(screen.getByTestId('mock-request-switch')).toBeInTheDocument());
  fireEvent.click(screen.getByTestId('mock-request-switch'));
  expect(screen.getByTestId('confirm-dialog-mock')).toBeInTheDocument();
}

describe('BillingPage plan overview layout', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockSubscription({
      plan: 'premium',
      status: 'active',
      effectivePlan: 'premium',
      billingCycle: 'monthly',
      featureLines: ['2 students', 'SMS alerts'],
      canChangePlan: true,
    });
    (billingApi.getInvoices as jest.Mock).mockResolvedValue([]);
  });

  it('places current plan and plan includes in a responsive md:grid-cols-2 row', async () => {
    render(<BillingPage />);

    await waitFor(() => {
      expect(screen.getByTestId('current-plan')).toBeInTheDocument();
    });

    const overview = screen.getByTestId('billing-plan-overview');
    expect(overview.className).toContain('md:grid-cols-2');
    expect(overview).toContainElement(screen.getByTestId('current-plan-card'));
    expect(overview).toContainElement(screen.getByTestId('plan-includes-card'));
  });
});

describe('BillingPage plan picker', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (billingApi.getInvoices as jest.Mock).mockResolvedValue([]);
  });

  it('offers checkout on the free plan where plans are sold', async () => {
    (billingApi.isCheckoutOpen as jest.Mock).mockResolvedValue(true);
    mockSubscription({ plan: 'free', status: 'active', effectivePlan: 'free' });
    render(<BillingPage />);

    const picker = await screen.findByTestId('upgrade-plan-picker-mock');
    expect(picker).toHaveAttribute('data-mode', 'checkout');
    expect(screen.queryByTestId('billing-checkout-closed')).not.toBeInTheDocument();
  });

  it('offers no checkout on the free plan where plans are not open yet, and says so', async () => {
    (billingApi.isCheckoutOpen as jest.Mock).mockResolvedValue(false);
    mockSubscription({ plan: 'free', status: 'active', effectivePlan: 'free' });
    render(<BillingPage />);

    expect(await screen.findByTestId('billing-checkout-closed')).toHaveTextContent(
      'Paid plans are not open yet.'
    );
    expect(screen.queryByTestId('upgrade-plan-picker-mock')).not.toBeInTheDocument();
  });

  it('still offers a plan switch to a paying customer where new plans are not open', async () => {
    (billingApi.isCheckoutOpen as jest.Mock).mockResolvedValue(false);
    mockSubscription(familySubscription);
    render(<BillingPage />);

    const picker = await screen.findByTestId('upgrade-plan-picker-mock');
    expect(picker).toHaveAttribute('data-mode', 'switch');
    expect(screen.queryByTestId('billing-checkout-closed')).not.toBeInTheDocument();
  });

  it('offers a plan switch on a running paid store subscription', async () => {
    mockSubscription(familySubscription);
    render(<BillingPage />);

    const picker = await screen.findByTestId('upgrade-plan-picker-mock');
    expect(picker).toHaveAttribute('data-mode', 'switch');
  });

  it('offers no switch on a coupon trial or a past-due card, where the API would refuse it', async () => {
    mockSubscription({ ...familySubscription, status: 'trialing', canChangePlan: false });
    render(<BillingPage />);

    await waitFor(() => expect(screen.getByTestId('current-plan')).toBeInTheDocument());
    expect(screen.queryByTestId('upgrade-plan-picker-mock')).not.toBeInTheDocument();
  });
});

describe('BillingPage plan switch flow', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockSubscription(familySubscription);
    (billingApi.getInvoices as jest.Mock).mockResolvedValue([]);
  });

  it('shows the full new subscription when the change applied now', async () => {
    (billingApi.changePlan as jest.Mock).mockResolvedValue({
      effective: 'now',
      subscription: {
        plan: 'premium',
        status: 'active',
        effectivePlan: 'premium',
        billingCycle: 'monthly',
        featureLines: ['2 students', 'Email and text alerts'],
        canChangePlan: true,
      },
    });
    await openSwitchDialog();

    fireEvent.click(screen.getByTestId('mock-confirm'));

    await waitFor(() =>
      expect(screen.queryByTestId('confirm-dialog-mock')).not.toBeInTheDocument()
    );
    expect(billingApi.changePlan).toHaveBeenCalledWith('premium', 'monthly');
    expect(screen.getByTestId('billing-toast')).toHaveTextContent('Your plan has been changed.');
    expect(screen.getByTestId('current-plan')).toHaveTextContent('Premium');
    // The plan benefits card follows the new plan instead of vanishing.
    expect(screen.getByTestId('plan-includes-card')).toHaveTextContent('Email and text alerts');
  });

  it('says the buyer keeps the current plan when the store scheduled the change', async () => {
    (billingApi.changePlan as jest.Mock).mockResolvedValue({
      effective: 'next_period',
      pendingPlan: { plan: 'premium', billingCycle: 'monthly' },
      subscription: familySubscription,
    });
    await openSwitchDialog();

    fireEvent.click(screen.getByTestId('mock-confirm'));

    await waitFor(() => expect(screen.getByTestId('billing-toast')).toBeInTheDocument());
    const toast = screen.getByTestId('billing-toast').textContent ?? '';
    expect(toast).toMatch(/switch to Premium is scheduled/i);
    expect(toast).toMatch(/keep your current plan until your next renewal date/i);
    expect(screen.getByTestId('current-plan')).toHaveTextContent('Family');
  });

  it('keeps the dialog open and shows the reason inside it when the change fails', async () => {
    (billingApi.changePlan as jest.Mock).mockRejectedValue(
      new ApiClientError('We could not change your plan right now. Nothing was changed.', 502)
    );
    await openSwitchDialog();

    fireEvent.click(screen.getByTestId('mock-confirm'));

    await waitFor(() =>
      expect(screen.getByTestId('mock-dialog-error')).toHaveTextContent(
        'We could not change your plan right now. Nothing was changed.'
      )
    );
    expect(screen.getByTestId('confirm-dialog-mock')).toBeInTheDocument();
    // Not in a toast behind the overlay.
    expect(screen.queryByTestId('billing-toast')).not.toBeInTheDocument();
  });

  it('falls back to a generic reason for an unexpected failure', async () => {
    (billingApi.changePlan as jest.Mock).mockRejectedValue(new Error('network'));
    await openSwitchDialog();

    fireEvent.click(screen.getByTestId('mock-confirm'));

    await waitFor(() =>
      expect(screen.getByTestId('mock-dialog-error')).toHaveTextContent(
        'Failed to change plan. Try again or contact support.'
      )
    );
  });

  it('ignores a dismiss while the change is in flight, then closes on request when idle', async () => {
    let resolveChange: (value: unknown) => void = () => undefined;
    (billingApi.changePlan as jest.Mock).mockReturnValue(
      new Promise((resolve) => {
        resolveChange = resolve;
      })
    );
    await openSwitchDialog();

    fireEvent.click(screen.getByTestId('mock-confirm'));
    await waitFor(() =>
      expect(screen.getByTestId('confirm-dialog-mock')).toHaveAttribute('data-submitting', 'true')
    );

    fireEvent.click(screen.getByTestId('mock-dismiss'));
    expect(screen.getByTestId('confirm-dialog-mock')).toBeInTheDocument();

    resolveChange({ effective: 'now', subscription: familySubscription });
    await waitFor(() =>
      expect(screen.queryByTestId('confirm-dialog-mock')).not.toBeInTheDocument()
    );

    fireEvent.click(screen.getByTestId('mock-request-switch'));
    expect(screen.getByTestId('confirm-dialog-mock')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('mock-dismiss'));
    expect(screen.queryByTestId('confirm-dialog-mock')).not.toBeInTheDocument();
  });

  it('clears an old error when the buyer starts a new switch', async () => {
    (billingApi.changePlan as jest.Mock).mockRejectedValue(new ApiClientError('Declined', 402));
    await openSwitchDialog();
    fireEvent.click(screen.getByTestId('mock-confirm'));
    await waitFor(() =>
      expect(screen.getByTestId('mock-dialog-error')).toHaveTextContent('Declined')
    );

    fireEvent.click(screen.getByTestId('mock-dismiss'));
    fireEvent.click(screen.getByTestId('mock-request-switch'));

    expect(screen.getByTestId('mock-dialog-error')).toHaveTextContent('');
  });
});

describe('BillingPage checkout', () => {
  const freePlan = { plan: 'free', status: 'active', effectivePlan: 'free' };

  beforeEach(() => {
    jest.clearAllMocks();
    mockQuery = {};
    (billingApi.getInvoices as jest.Mock).mockResolvedValue([]);
    (billingApi.isCheckoutOpen as jest.Mock).mockResolvedValue(true);
    mockSubscription(freePlan);
  });

  it('shows the reason the API gives when a checkout cannot start', async () => {
    (billingApi.createCheckout as jest.Mock).mockRejectedValue(
      new ApiClientError(
        'Your payment went through and your plan is being activated. You do not need to buy again.',
        409,
        'CHECKOUT_ALREADY_PAID'
      )
    );
    render(<BillingPage />);
    fireEvent.click(await screen.findByTestId('mock-checkout'));

    expect(await screen.findByTestId('billing-toast')).toHaveTextContent(
      'You do not need to buy again.'
    );
    expect(billingApi.createCheckout).toHaveBeenCalledWith('family', 'monthly');
  });

  it('falls back to a plain message for a failure with no reason', async () => {
    (billingApi.createCheckout as jest.Mock).mockRejectedValue(new Error('socket hang up'));
    render(<BillingPage />);
    fireEvent.click(await screen.findByTestId('mock-checkout'));

    expect(await screen.findByTestId('billing-toast')).toHaveTextContent(
      'Failed to start checkout'
    );
  });

  it('leaves for the store through the step that renews the sign-in', async () => {
    const storeUrl = 'https://store.example/buy/shop/family-monthly?sig=abc';
    (billingApi.createCheckout as jest.Mock).mockResolvedValue(storeUrl);
    render(<BillingPage />);
    fireEvent.click(await screen.findByTestId('mock-checkout'));

    await waitFor(() => expect(leaveForStore).toHaveBeenCalledWith(storeUrl));
    expect(screen.queryByTestId('billing-toast')).not.toBeInTheDocument();
  });

  it('does not leave when the checkout could not start', async () => {
    (billingApi.createCheckout as jest.Mock).mockRejectedValue(new Error('socket hang up'));
    render(<BillingPage />);
    fireEvent.click(await screen.findByTestId('mock-checkout'));

    await screen.findByTestId('billing-toast');
    expect(leaveForStore).not.toHaveBeenCalled();
  });

  it('leaves for the card page the same way', async () => {
    const cardUrl = 'https://store.example/wallet/shop?sig=abc';
    mockSubscription(familySubscription);
    (billingApi.createPortal as jest.Mock).mockResolvedValue(cardUrl);
    render(<BillingPage />);
    fireEvent.click(await screen.findByTestId('button-manage-billing'));

    await waitFor(() => expect(leaveForStore).toHaveBeenCalledWith(cardUrl));
  });
});

describe('BillingPage return from the store', () => {
  const freePlan = { plan: 'free', status: 'active', effectivePlan: 'free' };

  beforeEach(() => {
    jest.clearAllMocks();
    mockQuery = { checkout: 'return' };
    window.history.replaceState(null, '', '/dashboard/billing?checkout=return');
    (billingApi.getInvoices as jest.Mock).mockResolvedValue([]);
    (billingApi.isCheckoutOpen as jest.Mock).mockResolvedValue(true);
    mockSubscription(freePlan);
  });

  afterEach(() => {
    mockQuery = {};
  });

  it('asks nothing and shows no notice for a visitor who did not come from a checkout', async () => {
    mockQuery = {};
    render(<BillingPage />);

    await screen.findByTestId('upgrade-plan-picker-mock');
    expect(screen.queryByTestId('checkout-return')).not.toBeInTheDocument();
    expect(billingApi.getCheckoutState).not.toHaveBeenCalled();
  });

  it('says the payment was received and offers no second purchase while the plan is turned on', async () => {
    (billingApi.getCheckoutState as jest.Mock).mockResolvedValue('confirming');
    render(<BillingPage />);

    const notice = await screen.findByTestId('checkout-return');
    await waitFor(() => expect(notice).toHaveAttribute('data-phase', 'confirming'));
    expect(notice).toHaveTextContent('Payment received');
    expect(screen.getByTestId('current-plan')).toHaveTextContent('Free');
    expect(screen.queryByTestId('upgrade-plan-picker-mock')).not.toBeInTheDocument();
  });

  it('offers no purchase while it is still checking', async () => {
    (billingApi.getCheckoutState as jest.Mock).mockReturnValue(new Promise(() => undefined));
    render(<BillingPage />);

    const notice = await screen.findByTestId('checkout-return');
    expect(notice).toHaveAttribute('data-phase', 'checking');
    await waitFor(() => expect(screen.getByTestId('current-plan')).toBeInTheDocument());
    expect(screen.queryByTestId('upgrade-plan-picker-mock')).not.toBeInTheDocument();
  });

  it('shows the new plan, says so, and drops the return marker once the plan is on', async () => {
    (billingApi.getCheckoutState as jest.Mock).mockResolvedValue('active');
    (billingApi.getSubscription as jest.Mock)
      .mockResolvedValueOnce(freePlan)
      .mockResolvedValue(familySubscription);
    render(<BillingPage />);

    await waitFor(() => expect(screen.getByTestId('current-plan')).toHaveTextContent('Family'));
    expect(screen.getByTestId('billing-toast')).toHaveTextContent(
      'Payment received. Your Family plan is active.'
    );
    expect(screen.queryByTestId('checkout-return')).not.toBeInTheDocument();
    expect(window.location.search).toBe('');
    expect(screen.getByTestId('upgrade-plan-picker-mock')).toHaveAttribute('data-mode', 'switch');
  });

  it('treats an older ?checkout=success link the same way: the address proves nothing', async () => {
    mockQuery = { checkout: 'success' };
    (billingApi.getCheckoutState as jest.Mock).mockResolvedValue('confirming');
    render(<BillingPage />);

    const notice = await screen.findByTestId('checkout-return');
    await waitFor(() => expect(notice).toHaveAttribute('data-phase', 'confirming'));
    expect(screen.getByTestId('current-plan')).toHaveTextContent('Free');
  });
});

describe('BillingPage for a subscription the store still holds', () => {
  const PERIOD_END = '2027-01-10T00:00:00.000Z';
  const periodEndLabel = new Date(PERIOD_END).toLocaleDateString();
  const pausedFamily = {
    plan: 'family',
    status: 'paused',
    effectivePlan: 'free',
    billingCycle: 'monthly',
    currentPeriodEnd: PERIOD_END,
    canChangePlan: false,
    hasStoreSubscription: true,
    canCancel: true,
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockQuery = {};
    (billingApi.getInvoices as jest.Mock).mockResolvedValue([]);
    (billingApi.isCheckoutOpen as jest.Mock).mockResolvedValue(true);
  });

  it('lets a buyer on a store trial cancel', async () => {
    mockSubscription({
      ...familySubscription,
      status: 'trialing',
      hasStoreSubscription: true,
      canCancel: true,
    });
    render(<BillingPage />);

    expect(await screen.findByTestId('button-cancel-subscription')).toBeInTheDocument();
  });

  it('offers no cancel on a coupon trial, which the store does not hold', async () => {
    mockSubscription({
      ...familySubscription,
      status: 'trialing',
      canChangePlan: false,
      hasStoreSubscription: false,
      canCancel: false,
    });
    render(<BillingPage />);

    await waitFor(() => expect(screen.getByTestId('current-plan')).toBeInTheDocument());
    expect(screen.queryByTestId('button-cancel-subscription')).not.toBeInTheDocument();
  });

  it('offers no cancel once one is already scheduled', async () => {
    mockSubscription({
      ...familySubscription,
      currentPeriodEnd: PERIOD_END,
      cancelAtPeriodEnd: true,
      hasStoreSubscription: true,
      canCancel: false,
    });
    render(<BillingPage />);

    expect(await screen.findByTestId('plan-period')).toHaveTextContent(
      `Cancels on ${periodEndLabel}`
    );
    expect(screen.queryByTestId('button-cancel-subscription')).not.toBeInTheDocument();
  });

  it('tells a paused buyer where they stand and offers no second purchase', async () => {
    mockSubscription(pausedFamily);
    render(<BillingPage />);

    const notice = await screen.findByTestId('billing-subscription-paused');
    expect(notice).toHaveTextContent('Your subscription is paused');
    expect(notice).toHaveTextContent('To resume your Family plan');
    expect(screen.getByRole('link', { name: 'contact support' })).toHaveAttribute(
      'href',
      '/support'
    );
    // Paused is free for now, and the store still holds the subscription: no checkout
    // (the API would refuse it), no coupon trial over it, no renewal date.
    expect(screen.queryByTestId('upgrade-plan-picker-mock')).not.toBeInTheDocument();
    expect(screen.queryByTestId('billing-coupon-card')).not.toBeInTheDocument();
    expect(screen.queryByTestId('billing-checkout-closed')).not.toBeInTheDocument();
    expect(screen.queryByTestId('plan-period')).not.toBeInTheDocument();
    expect(screen.getByTestId('button-manage-billing')).toBeInTheDocument();
    expect(screen.getByTestId('button-cancel-subscription')).toBeInTheDocument();
  });

  it('cancels a paused subscription and says what that means', async () => {
    mockSubscription(pausedFamily);
    (billingApi.cancelSubscription as jest.Mock).mockResolvedValue({
      ...pausedFamily,
      cancelAtPeriodEnd: true,
      canCancel: false,
    });
    render(<BillingPage />);

    fireEvent.click(await screen.findByTestId('button-cancel-subscription'));
    expect(
      screen.getByText(
        `Your paused subscription ends on ${periodEndLabel} and you are not charged again. The account stays on the free plan.`
      )
    ).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('button-confirm-cancel'));

    await waitFor(() => expect(billingApi.cancelSubscription).toHaveBeenCalledTimes(1));
    expect(await screen.findByTestId('plan-period')).toHaveTextContent(
      `Cancels on ${periodEndLabel}`
    );
    expect(screen.queryByTestId('button-cancel-subscription')).not.toBeInTheDocument();
  });

  const pastDueFamily = {
    ...familySubscription,
    status: 'past_due',
    canChangePlan: false,
    hasStoreSubscription: true,
    canCancel: true,
  };
  const endedFamily = {
    plan: 'family',
    status: 'cancelled',
    effectivePlan: 'free',
    billingCycle: 'monthly',
    hasStoreSubscription: false,
    canCancel: false,
    endedForMissedPayment: true,
  };

  it('tells a past-due buyer the plan is ending, and offers no second checkout', async () => {
    mockSubscription(pastDueFamily);
    render(<BillingPage />);

    expect(await screen.findByTestId('billing-subscription-past-due')).toHaveTextContent(
      'Your Family plan is ending because of the missed payment, and nothing more will be charged.'
    );
    expect(screen.queryByTestId('upgrade-plan-picker-mock')).not.toBeInTheDocument();
    expect(screen.queryByTestId('billing-coupon-card')).not.toBeInTheDocument();
  });

  it('lets a past-due buyer end it now, and says it has ended', async () => {
    mockSubscription(pastDueFamily);
    (billingApi.cancelSubscription as jest.Mock).mockResolvedValue(endedFamily);
    render(<BillingPage />);

    fireEvent.click(await screen.findByTestId('button-cancel-subscription'));
    expect(
      screen.getByText(
        'Your last payment did not go through, so your Family plan ends now and you are not charged again. The account moves to the free plan.'
      )
    ).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('button-confirm-cancel'));

    expect(await screen.findByTestId('billing-toast')).toHaveTextContent(
      'Your subscription has ended. Nothing more will be charged.'
    );
    expect(screen.getByTestId('billing-plan-ended-payment')).toBeInTheDocument();
    expect(screen.queryByTestId('billing-subscription-past-due')).not.toBeInTheDocument();
  });

  it('says a plan ended for a missed payment and offers a plan again', async () => {
    mockSubscription(endedFamily);
    render(<BillingPage />);

    expect(await screen.findByTestId('billing-plan-ended-payment')).toHaveTextContent(
      'Your Family plan ended because a payment did not go through. You are on the Free plan now, and nothing more will be charged. You can choose a plan below to start again.'
    );
    expect(screen.getByTestId('upgrade-plan-picker-mock')).toHaveAttribute('data-mode', 'checkout');
  });

  it('does not offer a plan again where plans are not sold', async () => {
    mockSubscription(endedFamily);
    (billingApi.isCheckoutOpen as jest.Mock).mockResolvedValue(false);
    render(<BillingPage />);

    const notice = await screen.findByTestId('billing-plan-ended-payment');
    expect(notice).not.toHaveTextContent('choose a plan');
  });

  it('says a plan ended because its payment was refunded', async () => {
    mockSubscription({ ...endedFamily, endedForMissedPayment: false, endedForRefund: true });
    render(<BillingPage />);

    expect(await screen.findByTestId('billing-plan-ended-refund')).toHaveTextContent(
      'Your Family plan ended because its payment was refunded. You are on the Free plan now, and nothing more will be charged. You can choose a plan below to start again.'
    );
    expect(screen.queryByTestId('billing-plan-ended-payment')).not.toBeInTheDocument();
  });

  it('says nothing about a missed payment for a plan the buyer cancelled', async () => {
    mockSubscription({ ...endedFamily, endedForMissedPayment: false });
    render(<BillingPage />);

    await waitFor(() => expect(screen.getByTestId('current-plan')).toBeInTheDocument());
    expect(screen.queryByTestId('billing-plan-ended-payment')).not.toBeInTheDocument();
  });

  it('shows no renewal date for a subscription that has ended', async () => {
    mockSubscription({
      plan: 'family',
      status: 'cancelled',
      effectivePlan: 'free',
      currentPeriodEnd: PERIOD_END,
      hasStoreSubscription: false,
      canCancel: false,
    });
    render(<BillingPage />);

    expect(await screen.findByTestId('billing-coupon-card')).toBeInTheDocument();
    expect(screen.queryByTestId('plan-period')).not.toBeInTheDocument();
    expect(screen.getByTestId('upgrade-plan-picker-mock')).toHaveAttribute('data-mode', 'checkout');
  });

  it('keeps the earlier cancel rule for an API that does not say who may cancel', async () => {
    mockSubscription(familySubscription);
    render(<BillingPage />);

    expect(await screen.findByTestId('button-cancel-subscription')).toBeInTheDocument();
  });
});
