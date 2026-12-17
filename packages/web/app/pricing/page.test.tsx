/**
 * @jest-environment jsdom
 */
import '@testing-library/jest-dom';
import { render, screen, waitFor } from '@testing-library/react';
import { billingApi } from '@/lib/api/billing';
import PricingPage from './page';

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn() }),
}));

jest.mock('@/lib/api/billing', () => ({
  billingApi: { validateCoupon: jest.fn(), isCheckoutOpen: jest.fn() },
}));

const PAID_PLANS = ['starter', 'premium', 'family'] as const;

beforeEach(() => {
  (billingApi.isCheckoutOpen as jest.Mock).mockResolvedValue(true);
});

describe('PricingPage plan card layout', () => {
  it('renders all plan CTAs and pins footers for equal-height cards', async () => {
    render(<PricingPage />);
    await waitFor(() => expect(screen.getByTestId('select-starter')).toBeEnabled());
    expect(screen.getByTestId('pricing-page')).toBeInTheDocument();
    const planIds = ['free', 'starter', 'premium', 'family'] as const;
    for (const id of planIds) {
      expect(screen.getByTestId(`plan-card-${id}`)).toBeInTheDocument();
      expect(screen.getByTestId(`select-${id}`)).toBeInTheDocument();
    }
    for (const id of planIds) {
      const card = screen.getByTestId(`plan-card-${id}`);
      expect(card).toHaveClass('h-full');
      const content = card.querySelector('[data-slot="card-content"]');
      expect(content).toHaveClass('flex-1');
      const footer = card.querySelector('[data-slot="card-footer"]');
      expect(footer).toHaveClass('mt-auto');
    }
  });
});

describe('PricingPage renewal and refund note', () => {
  it('says plans renew, can be cancelled and are refunded, and links the terms', async () => {
    render(<PricingPage />);
    await waitFor(() => expect(screen.getByTestId('select-starter')).toBeEnabled());
    const note = screen.getByTestId('pricing-terms-note');
    expect(note).toHaveTextContent(/renew each month or year until you cancel/);
    expect(note).toHaveTextContent(/refunded in full if you ask within 14 days/);
    expect(note.querySelector('a')).toHaveAttribute('href', '/terms#billing');
  });
});

describe('PricingPage where plans are sold', () => {
  it('lets a visitor start a paid plan', async () => {
    render(<PricingPage />);

    for (const id of PAID_PLANS) {
      await waitFor(() => expect(screen.getByTestId(`select-${id}`)).toBeEnabled());
      expect(screen.getByTestId(`select-${id}`)).toHaveTextContent('Get Started');
    }
    expect(screen.queryByTestId('pricing-checkout-closed')).not.toBeInTheDocument();
    expect(screen.getByTestId('coupon-section')).toBeInTheDocument();
  });
});

describe('PricingPage where plans are not open yet', () => {
  beforeEach(() => {
    (billingApi.isCheckoutOpen as jest.Mock).mockResolvedValue(false);
  });

  it('says so, and offers no way into a checkout', async () => {
    render(<PricingPage />);

    expect(await screen.findByTestId('pricing-checkout-closed')).toHaveTextContent(
      'Paid plans are not open yet.'
    );
    for (const id of PAID_PLANS) {
      expect(screen.getByTestId(`select-${id}`)).toBeDisabled();
      expect(screen.getByTestId(`select-${id}`)).toHaveTextContent('Opens soon');
    }
    expect(screen.queryByTestId('coupon-section')).not.toBeInTheDocument();
  });

  it('still lets a visitor sign up free', async () => {
    render(<PricingPage />);

    await screen.findByTestId('pricing-checkout-closed');
    expect(screen.getByTestId('select-free')).toBeEnabled();
    expect(screen.getByTestId('select-free')).toHaveTextContent('Sign Up Free');
  });
});

describe('PricingPage before the site has answered', () => {
  it('keeps paid plans unclickable', () => {
    (billingApi.isCheckoutOpen as jest.Mock).mockReturnValue(new Promise(() => undefined));
    render(<PricingPage />);

    for (const id of PAID_PLANS) {
      expect(screen.getByTestId(`select-${id}`)).toBeDisabled();
    }
    expect(screen.queryByTestId('pricing-checkout-closed')).not.toBeInTheDocument();
  });
});
