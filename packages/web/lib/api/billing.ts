import { apiClient } from './client';
import type { BillingCycle } from '@/lib/billing/planCatalog';

export interface IPlanFeatures {
  readonly maxStudents: number;
  readonly emailNotifications: boolean;
  readonly smsNotifications: boolean;
  readonly prioritySupport: boolean;
  readonly advancedAnalytics: boolean;
}

export interface ISubscriptionInfo {
  readonly plan: string;
  readonly status: string;
  /** The plan whose limits apply now; 'free' once cancelled, paused or lapsed. */
  readonly effectivePlan?: string;
  readonly maxStudents?: number;
  readonly features?: IPlanFeatures;
  readonly featureLines?: readonly string[];
  readonly currentPeriodStart?: string;
  readonly currentPeriodEnd?: string;
  readonly trialEnd?: string;
  readonly billingCycle?: string;
  readonly cancelAtPeriodEnd?: boolean;
  /** True only for a running paid store subscription (not a coupon trial or a past-due card). */
  readonly canChangePlan?: boolean;
  /** True while the store holds a subscription for this buyer, paused and past-due ones included. */
  readonly hasStoreSubscription?: boolean;
  /** True when the buyer can cancel from the billing page. */
  readonly canCancel?: boolean;
  /** The paid plan ended because a payment did not go through. */
  readonly endedForMissedPayment?: boolean;
  /** The paid plan ended because its payment was refunded. */
  readonly endedForRefund?: boolean;
}

/** What the API answers to a plan change: when it applies, plus the full subscription. */
export interface IChangePlanResult {
  readonly subscription: ISubscriptionInfo;
  /** `next_period`: the store scheduled it, and the buyer keeps the current plan until renewal. */
  readonly effective: 'now' | 'next_period';
  readonly pendingPlan?: { readonly plan: string; readonly billingCycle: BillingCycle };
}

export interface IInvoice {
  readonly id: string;
  readonly amount: number;
  readonly currency: string;
  readonly status: string;
  readonly date: string;
  readonly pdfUrl?: string;
  readonly hostedUrl?: string;
}

interface ICheckoutResponse {
  readonly success: boolean;
  readonly sessionId: string;
  readonly url: string;
}

interface IPortalResponse {
  readonly success: boolean;
  readonly url: string;
}

interface ISubscriptionResponse {
  readonly success: boolean;
  readonly subscription: ISubscriptionInfo;
}

interface IChangePlanResponse extends ISubscriptionResponse, IChangePlanResult {}

interface ICheckoutStatusResponse {
  readonly success: boolean;
  readonly checkoutOpen: boolean;
}

/**
 * Where a buyer who came back from the store stands (GET /billing/checkout/status):
 * `active` the plan is on, `confirming` the store has the payment and the plan is being
 * turned on, `none` no payment has come through, `unknown` it could not be checked.
 */
export type CheckoutState = 'active' | 'confirming' | 'none' | 'unknown';

const CHECKOUT_STATES: readonly CheckoutState[] = ['active', 'confirming', 'none', 'unknown'];

interface ICheckoutStateResponse {
  readonly success: boolean;
  readonly state: CheckoutState;
}

interface IInvoicesResponse {
  readonly success: boolean;
  readonly invoices: IInvoice[];
}

/**
 * Billing API client.
 */
export const billingApi = {
  /**
   * Get current subscription status.
   */
  async getSubscription(): Promise<ISubscriptionInfo> {
    try {
      const res = await apiClient.get<ISubscriptionResponse>('/billing/subscription');
      return res.subscription;
    } catch (error) {
      console.error('Failed to load subscription:', error);
      return { plan: 'free', status: 'active' };
    }
  },

  /**
   * Whether this site sells plans yet (GET /billing/status, no sign-in needed).
   * Any failure reads as closed, so the site never offers a checkout the API would refuse.
   */
  async isCheckoutOpen(): Promise<boolean> {
    try {
      const res = await apiClient.get<ICheckoutStatusResponse>('/billing/status');
      return res.checkoutOpen === true;
    } catch {
      return false;
    }
  },

  /**
   * Start a store checkout and return the address of its payment page. Throws on
   * failure so the page can say why (not open yet, already paid, store unavailable).
   * @param plan - Subscription plan (starter, premium, family)
   * @param billingCycle - monthly or annual
   */
  async createCheckout(
    plan: string,
    billingCycle: 'monthly' | 'annual' = 'monthly'
  ): Promise<string> {
    try {
      const res = await apiClient.post<ICheckoutResponse>('/billing/checkout', {
        plan,
        billingCycle,
      });
      return res.url;
    } catch (error) {
      console.error('Failed to create checkout:', error);
      throw error;
    }
  },

  /**
   * Where a buyer who came back from the store stands. The store returns a buyer who
   * paid and one who backed out to the same address, so the page asks. Any failure
   * reads as `unknown`, never as "not paid".
   */
  async getCheckoutState(): Promise<CheckoutState> {
    try {
      const res = await apiClient.get<ICheckoutStateResponse>('/billing/checkout/status');
      return CHECKOUT_STATES.includes(res.state) ? res.state : 'unknown';
    } catch {
      return 'unknown';
    }
  },

  /**
   * Cancel the paid subscription at the end of the current period.
   */
  async cancelSubscription(): Promise<ISubscriptionInfo | null> {
    try {
      const res = await apiClient.post<ISubscriptionResponse>('/billing/cancel');
      return res.subscription;
    } catch (error) {
      console.error('Failed to cancel subscription:', error);
      return null;
    }
  },

  /**
   * Switch the paid subscription to another plan or billing cycle. Throws on
   * failure so the caller can show the reason next to the confirm button.
   */
  async changePlan(
    plan: string,
    billingCycle: BillingCycle = 'monthly'
  ): Promise<IChangePlanResult> {
    try {
      const res = await apiClient.post<IChangePlanResponse>('/billing/change-plan', {
        plan,
        billingCycle,
        confirmed: true,
      });
      return {
        subscription: res.subscription,
        effective: res.effective,
        ...(res.pendingPlan ? { pendingPlan: res.pendingPlan } : {}),
      };
    } catch (error) {
      console.error('Failed to change plan:', error);
      throw error;
    }
  },

  /**
   * The store's page to update the card on a paid subscription, or the
   * in-app billing page when there is none.
   */
  async createPortal(): Promise<string | null> {
    try {
      const res = await apiClient.post<IPortalResponse>('/billing/portal');
      return res.url;
    } catch (error) {
      console.error('Failed to create portal session:', error);
      return null;
    }
  },

  /**
   * Get invoice history.
   */
  async getInvoices(): Promise<IInvoice[]> {
    try {
      const res = await apiClient.get<IInvoicesResponse>('/billing/invoices');
      return res.invoices;
    } catch (error) {
      console.error('Failed to load invoices:', error);
      return [];
    }
  },

  /**
   * Validate a coupon code.
   */
  async validateCoupon(code: string): Promise<{
    valid: boolean;
    coupon?: { code: string; type: string; value: number; discountLabel: string };
    error?: string;
  }> {
    try {
      return await apiClient.post('/billing/validate-coupon', { code });
    } catch {
      return { valid: false, error: 'Failed to validate coupon' };
    }
  },

  /**
   * Redeem a free-time coupon (trial_extension or free_plan) to start a trial
   * subscription without going through store checkout.
   */
  async redeemCoupon(
    code: string,
    plan?: string
  ): Promise<{
    success: boolean;
    subscription?: { plan: string; status: string; trialEnd: string };
    message?: string;
    error?: string;
  }> {
    try {
      return await apiClient.post('/billing/redeem-coupon', { code, plan });
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Failed to redeem coupon',
      };
    }
  },
};
