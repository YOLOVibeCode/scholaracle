'use client';

import { Suspense, useEffect, useState, useMemo, useCallback } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { CreditCard, ExternalLink, FileText, Gift } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { billingApi, type ISubscriptionInfo, type IInvoice } from '@/lib/api/billing';
import { TrialCountdownBanner } from '@/components/billing/TrialCountdownBanner';
import { PlanIncludesCard } from '@/components/billing/PlanIncludesCard';
import { UpgradePlanPicker } from '@/components/billing/UpgradePlanPicker';
import { ChangePlanConfirmDialog } from '@/components/billing/ChangePlanConfirmDialog';
import { InvoiceHistoryList } from '@/components/billing/InvoiceHistoryList';
import { CheckoutReturnCard } from '@/components/billing/CheckoutReturnCard';
import { leaveForStore } from '@/lib/billing/leaveForStore';
import { isCheckoutUnsettled, useCheckoutReturn } from '@/lib/billing/useCheckoutReturn';
import type { BillingCycle } from '@/lib/billing/planCatalog';
import { ApiClientError } from '@/lib/api/client';

const PLAN_LABELS: Record<string, string> = {
  free: 'Free',
  starter: 'Starter',
  premium: 'Premium',
  family: 'Family',
  enterprise: 'Enterprise',
};

const STATUS_VARIANTS: Record<string, 'default' | 'secondary' | 'destructive' | 'outline'> = {
  active: 'default',
  trialing: 'secondary',
  past_due: 'destructive',
  paused: 'secondary',
  cancelled: 'outline',
};

/** Statuses whose subscription has no next charge to announce. */
const NO_RENEWAL_STATUSES = new Set(['paused', 'cancelled']);

function BillingPageContent() {
  const searchParams = useSearchParams();
  const upgradePlan = useMemo(() => searchParams.get('upgrade') ?? null, [searchParams]);
  const cycleParam = useMemo(
    () => (searchParams.get('cycle') === 'annual' ? 'annual' : 'monthly') as BillingCycle,
    [searchParams]
  );

  const couponParam = useMemo(() => searchParams.get('coupon') ?? null, [searchParams]);
  // Set once: the store sends every buyer back with ?checkout=…, paid or not.
  const [isReturningFromStore] = useState(() => searchParams.get('checkout') !== null);

  const [subscription, setSubscription] = useState<ISubscriptionInfo | null>(null);
  const [invoices, setInvoices] = useState<IInvoice[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  // Whether this site sells plans yet; closed until the API says otherwise.
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [isPortalLoading, setIsPortalLoading] = useState(false);
  const [isCancelling, setIsCancelling] = useState(false);
  const [showCancelConfirm, setShowCancelConfirm] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [toastType, setToastType] = useState<'error' | 'success'>('error');

  const [couponCode, setCouponCode] = useState(couponParam ?? '');
  const [isRedeeming, setIsRedeeming] = useState(false);
  const [switchTarget, setSwitchTarget] = useState<{
    plan: string;
    cycle: BillingCycle;
  } | null>(null);
  const [isSwitching, setIsSwitching] = useState(false);
  const [switchError, setSwitchError] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const [sub, inv, isOpen] = await Promise.all([
          billingApi.getSubscription(),
          billingApi.getInvoices(),
          billingApi.isCheckoutOpen(),
        ]);
        setSubscription(sub);
        setInvoices(inv);
        setCheckoutOpen(isOpen === true);
      } finally {
        setIsLoading(false);
      }
    })();
  }, []);

  const showToast = useCallback((message: string, type: 'error' | 'success') => {
    setToastType(type);
    setToast(message);
  }, []);

  const handlePlanActive = useCallback(() => {
    void (async () => {
      const [sub, inv] = await Promise.all([
        billingApi.getSubscription(),
        billingApi.getInvoices(),
      ]);
      setSubscription(sub);
      setInvoices(inv);
      const label = PLAN_LABELS[sub.plan];
      showToast(
        label && sub.plan !== 'free'
          ? `Payment received. Your ${label} plan is active.`
          : 'Payment received. Your plan is active.',
        'success'
      );
    })();
  }, [showToast]);

  const checkoutReturn = useCheckoutReturn(isReturningFromStore, handlePlanActive);

  // Once the answer is final, drop ?checkout=… so a reload does not ask again.
  useEffect(() => {
    if (checkoutReturn === 'active' || checkoutReturn === 'not_paid') {
      window.history.replaceState(null, '', window.location.pathname);
    }
  }, [checkoutReturn]);

  const handleManageBilling = async () => {
    setIsPortalLoading(true);
    setToast(null);
    const url = await billingApi.createPortal();
    setIsPortalLoading(false);
    if (url) {
      await leaveForStore(url);
    } else {
      setToast('Failed to open billing portal');
    }
  };

  const handleCancel = async (): Promise<void> => {
    setIsCancelling(true);
    setToast(null);
    const wasPastDue = subscription?.status === 'past_due';
    const updated = await billingApi.cancelSubscription();
    setIsCancelling(false);
    setShowCancelConfirm(false);
    if (updated) {
      setSubscription(updated);
      showToast(
        wasPastDue
          ? 'Your subscription has ended. Nothing more will be charged.'
          : 'Your subscription will end at the close of this billing period.',
        'success'
      );
    } else {
      showToast('Failed to cancel subscription', 'error');
    }
  };

  const handleSwitchRequest = (plan: string, billingCycle: BillingCycle) => {
    setSwitchError(null);
    setSwitchTarget({ plan, cycle: billingCycle });
  };

  const handleSwitchDialogChange = (open: boolean) => {
    if (open || isSwitching) return;
    setSwitchTarget(null);
    setSwitchError(null);
  };

  const handleConfirmSwitch = async () => {
    if (!switchTarget) return;
    setIsSwitching(true);
    setToast(null);
    setSwitchError(null);
    try {
      const result = await billingApi.changePlan(switchTarget.plan, switchTarget.cycle);
      setSwitchTarget(null);
      setSubscription(result.subscription);
      const pendingLabel = result.pendingPlan ? PLAN_LABELS[result.pendingPlan.plan] : null;
      showToast(
        result.effective === 'next_period'
          ? `Your switch${pendingLabel ? ` to ${pendingLabel}` : ''} is scheduled. You keep your current plan until your next renewal date.`
          : 'Your plan has been changed.',
        'success'
      );
    } catch (error) {
      // Shown inside the dialog, which stays open so the buyer can retry or keep their plan.
      setSwitchError(
        error instanceof ApiClientError
          ? error.message
          : 'Failed to change plan. Try again or contact support.'
      );
    } finally {
      setIsSwitching(false);
    }
  };

  const handleUpgrade = async (plan: string, billingCycle: BillingCycle = 'monthly') => {
    setToast(null);
    try {
      await leaveForStore(await billingApi.createCheckout(plan, billingCycle));
    } catch (error) {
      // The API says why: not open yet, already paid, or the store cannot be reached.
      showToast(
        error instanceof ApiClientError ? error.message : 'Failed to start checkout',
        'error'
      );
    }
  };

  const handleRedeemCoupon = async () => {
    if (!couponCode.trim()) return;
    setIsRedeeming(true);
    setToast(null);
    const result = await billingApi.redeemCoupon(couponCode.trim(), upgradePlan ?? undefined);
    setIsRedeeming(false);
    if (result.success && result.subscription) {
      showToast(
        result.message
          ? `Coupon applied: ${result.message}. Enjoy your free trial!`
          : 'Coupon redeemed! Your trial is active.',
        'success'
      );
      setSubscription({
        plan: result.subscription.plan,
        status: result.subscription.status,
        currentPeriodEnd: result.subscription.trialEnd,
      });
      setCouponCode('');
    } else {
      showToast(result.error ?? 'Failed to redeem coupon', 'error');
    }
  };

  if (isLoading) {
    return (
      <div className="space-y-6" data-testid="billing-page">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Billing</h1>
          <p className="text-gray-600 dark:text-gray-400">Loading...</p>
        </div>
      </div>
    );
  }

  const isFreePlan = (subscription?.effectivePlan ?? subscription?.plan) === 'free';
  const paidPlan = subscription?.plan ?? 'starter';
  const paidCycle = (
    subscription?.billingCycle === 'annual' ? 'annual' : 'monthly'
  ) as BillingCycle;
  const switchDisabled = Boolean(subscription?.cancelAtPeriodEnd);
  // A switch needs a running paid store subscription. A coupon trial, an admin grant or a
  // past-due card gets no switch picker: the API would refuse it with a 409.
  const canSwitch = !isFreePlan && Boolean(subscription?.canChangePlan);
  // The store still holds a subscription (running, paused or past due): the buyer manages
  // that one, and is offered no second purchase and no coupon trial over it.
  const hasStoreSubscription = Boolean(subscription?.hasStoreSubscription);
  const isPaused = hasStoreSubscription && subscription?.status === 'paused';
  const isPastDue = hasStoreSubscription && subscription?.status === 'past_due';
  // The API says who may cancel. An API that does not say yet keeps the earlier rule.
  const canCancel =
    subscription?.canCancel ??
    (!isFreePlan && subscription?.status === 'active' && !subscription.cancelAtPeriodEnd);
  const periodEndLabel = subscription?.currentPeriodEnd
    ? new Date(subscription.currentPeriodEnd).toLocaleDateString()
    : null;
  const periodLine = !periodEndLabel
    ? null
    : subscription?.cancelAtPeriodEnd
      ? `Cancels on ${periodEndLabel}`
      : NO_RENEWAL_STATUSES.has(subscription?.status ?? '')
        ? null
        : `Renews on ${periodEndLabel}`;
  const paidPlanLabel = PLAN_LABELS[paidPlan] ?? 'paid';

  return (
    <div className="space-y-6" data-testid="billing-page">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Billing</h1>
        <p className="text-gray-600 dark:text-gray-400">Manage your subscription and billing</p>
      </div>

      {subscription?.status === 'trialing' &&
        (subscription.trialEnd ?? subscription.currentPeriodEnd) && (
          <TrialCountdownBanner
            trialEndIso={subscription.trialEnd ?? subscription.currentPeriodEnd ?? ''}
          />
        )}

      {toast && (
        <div
          role="alert"
          data-testid="billing-toast"
          className={`rounded-md border p-3 text-sm ${
            toastType === 'success'
              ? 'border-green-200 bg-green-50 text-green-800 dark:border-green-800 dark:bg-green-950 dark:text-green-200'
              : 'border-red-200 bg-red-50 text-red-800 dark:border-red-800 dark:bg-red-950 dark:text-red-200'
          }`}
        >
          {toast}
        </div>
      )}

      <CheckoutReturnCard phase={checkoutReturn} />

      <div className="grid gap-6 md:grid-cols-2 md:items-start" data-testid="billing-plan-overview">
        <Card data-testid="current-plan-card">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <CreditCard className="h-5 w-5" />
              Current Plan
            </CardTitle>
            <CardDescription>Your active subscription details</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-center gap-3">
              <span className="text-2xl font-bold" data-testid="current-plan">
                {PLAN_LABELS[subscription?.plan ?? 'free'] ?? subscription?.plan}
              </span>
              <Badge
                variant={STATUS_VARIANTS[subscription?.status ?? 'active'] ?? 'outline'}
                data-testid="plan-status"
              >
                {subscription?.status ?? 'active'}
              </Badge>
            </div>

            {subscription?.billingCycle && (
              <p className="text-sm text-gray-600 dark:text-gray-400">
                Billed {subscription.billingCycle}
              </p>
            )}

            {periodLine && (
              <p className="text-sm text-gray-600 dark:text-gray-400" data-testid="plan-period">
                {periodLine}
              </p>
            )}
          </CardContent>
          {(!isFreePlan || hasStoreSubscription) && (
            <CardFooter className="flex flex-wrap items-center gap-3">
              <Button
                variant="outline"
                onClick={() => void handleManageBilling()}
                disabled={isPortalLoading}
                data-testid="button-manage-billing"
              >
                <ExternalLink className="mr-2 h-4 w-4" />
                {isPortalLoading ? 'Opening...' : 'Update card'}
              </Button>
              {canCancel && (
                <Button
                  variant="ghost"
                  onClick={() => setShowCancelConfirm(true)}
                  disabled={isCancelling}
                  data-testid="button-cancel-subscription"
                >
                  Cancel subscription
                </Button>
              )}
            </CardFooter>
          )}
        </Card>

        <PlanIncludesCard subscription={subscription} />
      </div>

      {isPaused && (
        <Card data-testid="billing-subscription-paused">
          <CardHeader>
            <CardTitle>Your subscription is paused</CardTitle>
            <CardDescription>
              You are not charged while it is paused, and the account has the Free plan&apos;s
              limits until it resumes. To resume your {paidPlanLabel} plan,{' '}
              <Link href="/support" className="underline">
                contact support
              </Link>
              . You can also cancel it here.
            </CardDescription>
          </CardHeader>
        </Card>
      )}

      {isPastDue && (
        <Card data-testid="billing-subscription-past-due">
          <CardHeader>
            <CardTitle>Your last payment did not go through</CardTitle>
            <CardDescription>
              {`Your ${paidPlanLabel} plan is ending because of the missed payment, and nothing more will be charged. Once it has ended you can choose a plan again.`}
            </CardDescription>
          </CardHeader>
        </Card>
      )}

      {subscription?.endedForRefund && (
        <Card data-testid="billing-plan-ended-refund">
          <CardHeader>
            <CardTitle>Your paid plan ended</CardTitle>
            <CardDescription>
              {`Your ${paidPlanLabel} plan ended because its payment was refunded. You are on the Free plan now, and nothing more will be charged.`}
              {checkoutOpen ? ' You can choose a plan below to start again.' : ''}
            </CardDescription>
          </CardHeader>
        </Card>
      )}

      {subscription?.endedForMissedPayment && (
        <Card data-testid="billing-plan-ended-payment">
          <CardHeader>
            <CardTitle>Your paid plan ended</CardTitle>
            <CardDescription>
              {`Your ${paidPlanLabel} plan ended because a payment did not go through. You are on the Free plan now, and nothing more will be charged.`}
              {checkoutOpen ? ' You can choose a plan below to start again.' : ''}
            </CardDescription>
          </CardHeader>
        </Card>
      )}

      {isFreePlan && !checkoutOpen && !hasStoreSubscription && (
        <Card data-testid="billing-checkout-closed">
          <CardHeader>
            <CardTitle>Paid plans</CardTitle>
            <CardDescription>
              Paid plans are not open yet. You are on the Free plan, and nothing is charged.
            </CardDescription>
          </CardHeader>
        </Card>
      )}

      {((isFreePlan &&
        checkoutOpen &&
        !hasStoreSubscription &&
        !isCheckoutUnsettled(checkoutReturn)) ||
        canSwitch) && (
        <UpgradePlanPicker
          mode={isFreePlan ? 'checkout' : 'switch'}
          initialPlan={isFreePlan ? upgradePlan : paidPlan}
          initialCycle={isFreePlan ? cycleParam : paidCycle}
          currentPlan={isFreePlan ? undefined : paidPlan}
          currentCycle={isFreePlan ? undefined : paidCycle}
          switchDisabled={!isFreePlan && switchDisabled}
          onCheckout={(plan, cycle) => void handleUpgrade(plan, cycle)}
          onSwitchRequest={handleSwitchRequest}
        />
      )}

      {isFreePlan && !hasStoreSubscription && (
        <Card data-testid="billing-coupon-card">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Gift className="h-5 w-5" />
              Have a coupon code?
            </CardTitle>
            <CardDescription>Enter a coupon code to start a free trial</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="flex gap-2">
              <Input
                data-testid="input-redeem-coupon"
                placeholder="e.g. TRYME30"
                value={couponCode}
                onChange={(e) => setCouponCode(e.target.value.toUpperCase())}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleRedeemCoupon();
                }}
              />
              <Button
                onClick={() => void handleRedeemCoupon()}
                disabled={isRedeeming || !couponCode.trim()}
                data-testid="button-redeem-coupon"
              >
                {isRedeeming ? 'Redeeming...' : 'Redeem'}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <FileText className="h-5 w-5" />
            Invoice History
          </CardTitle>
          <CardDescription>Your recent invoices</CardDescription>
        </CardHeader>
        <CardContent>
          <InvoiceHistoryList invoices={invoices} />
        </CardContent>
      </Card>

      {switchTarget && canSwitch && (
        <ChangePlanConfirmDialog
          open={Boolean(switchTarget)}
          onOpenChange={handleSwitchDialogChange}
          currentPlan={paidPlan}
          currentCycle={paidCycle}
          targetPlan={switchTarget.plan}
          targetCycle={switchTarget.cycle}
          isSubmitting={isSwitching}
          error={switchError}
          onConfirm={() => void handleConfirmSwitch()}
        />
      )}

      <Dialog open={showCancelConfirm} onOpenChange={setShowCancelConfirm}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Cancel your subscription?</DialogTitle>
            <DialogDescription>
              {isPastDue
                ? `Your last payment did not go through, so your ${paidPlanLabel} plan ends now and you are not charged again. The account moves to the free plan.`
                : isPaused
                  ? `Your paused subscription ends ${periodEndLabel ? `on ${periodEndLabel}` : 'at the end of this billing period'} and you are not charged again. The account stays on the free plan.`
                  : `You keep ${PLAN_LABELS[subscription?.plan ?? 'free'] ?? 'your plan'} until ${periodEndLabel ?? 'the end of this billing period'}. After that the account moves to the free plan and you are not charged again.`}
            </DialogDescription>
          </DialogHeader>
          <div className="flex justify-end gap-2 pt-4">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setShowCancelConfirm(false)}
              disabled={isCancelling}
            >
              Keep subscription
            </Button>
            <Button
              variant="destructive"
              size="sm"
              onClick={() => void handleCancel()}
              disabled={isCancelling}
              data-testid="button-confirm-cancel"
            >
              {isCancelling ? 'Cancelling...' : 'Cancel subscription'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function BillingPage() {
  return (
    <Suspense
      fallback={
        <div className="space-y-6" data-testid="billing-page">
          <div>
            <h1 className="text-3xl font-bold tracking-tight">Billing</h1>
            <p className="text-gray-600 dark:text-gray-400">Loading...</p>
          </div>
        </div>
      }
    >
      <BillingPageContent />
    </Suspense>
  );
}
