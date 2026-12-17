'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Check } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { billingApi } from '@/lib/api/billing';
import { PRICING_PAGE_PLANS, type BillingCycle } from '@/lib/billing/planCatalog';

const PLANS = PRICING_PAGE_PLANS;

/** The button under a plan: free sign-up always works; a paid plan only where plans are sold. */
function paidPlanLabel(plan: string | null, checkoutOpen: boolean | null): string {
  if (!plan) {
    return 'Sign Up Free';
  }
  return checkoutOpen === false ? 'Opens soon' : 'Get Started';
}

export default function PricingPage() {
  const router = useRouter();
  const [billingCycle, setBillingCycle] = useState<BillingCycle>('monthly');
  const [couponCode, setCouponCode] = useState('');
  const [couponResult, setCouponResult] = useState<{
    valid: boolean;
    discountLabel?: string;
    error?: string;
  } | null>(null);
  const [validating, setValidating] = useState(false);
  // null while the site is still asking whether plans can be bought here.
  const [checkoutOpen, setCheckoutOpen] = useState<boolean | null>(null);

  useEffect(() => {
    let isCurrent = true;
    void billingApi.isCheckoutOpen().then((isOpen) => {
      if (isCurrent) {
        setCheckoutOpen(isOpen);
      }
    });
    return () => {
      isCurrent = false;
    };
  }, []);

  const handleSelectPlan = (plan: string | null) => {
    if (!plan) {
      router.push('/register');
      return;
    }
    if (checkoutOpen !== true) {
      return;
    }
    const couponParam = couponResult?.valid && couponCode ? `&coupon=${encodeURIComponent(couponCode)}` : '';
    router.push(`/dashboard/billing?upgrade=${plan}&cycle=${billingCycle}${couponParam}`);
  };

  const handleValidateCoupon = async () => {
    if (!couponCode.trim()) return;
    setValidating(true);
    setCouponResult(null);
    try {
      const res = await billingApi.validateCoupon(couponCode.trim());
      if (res.valid && res.coupon) {
        setCouponResult({ valid: true, discountLabel: res.coupon.discountLabel });
      } else {
        setCouponResult({ valid: false, error: res.error ?? 'Invalid coupon' });
      }
    } catch {
      setCouponResult({ valid: false, error: 'Failed to validate coupon' });
    } finally {
      setValidating(false);
    }
  };

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-950" data-testid="pricing-page">
      <div className="mx-auto max-w-5xl px-4 py-16">
        <div className="text-center">
          <h1 className="text-4xl font-bold tracking-tight">Simple, transparent pricing</h1>
          <p className="mt-4 text-lg text-gray-600 dark:text-gray-400">
            $9.99 per student per month. One dashboard, one bill — the primary account holder pays.
          </p>
          <p className="mt-2 text-sm text-gray-600 dark:text-gray-400" data-testid="pricing-sharing-note">
            Sharing a student with co-parents, guardians and caregivers is included and does not count
            against their plan.
          </p>
          {checkoutOpen === false && (
            <p
              className="mx-auto mt-4 max-w-xl rounded-md border border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100"
              data-testid="pricing-checkout-closed"
            >
              Paid plans are not open yet. The Free plan is available today.
            </p>
          )}
        </div>

        <div className="mx-auto mt-8 flex items-center justify-center gap-3" data-testid="billing-cycle-toggle">
          <span className={billingCycle === 'monthly' ? 'font-medium' : 'text-muted-foreground'}>
            Monthly
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={billingCycle === 'annual'}
            onClick={() => setBillingCycle((c) => (c === 'monthly' ? 'annual' : 'monthly'))}
            className="relative inline-flex h-6 w-11 flex-shrink-0 cursor-pointer rounded-full border-2 border-transparent bg-gray-200 transition-colors focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 dark:bg-gray-700 aria-checked:bg-blue-600"
            data-testid="toggle-annual"
          >
            <span
              className="pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition-transform aria-checked:translate-x-5"
              style={{ transform: billingCycle === 'annual' ? 'translateX(1.25rem)' : 'translateX(0)' }}
            />
          </button>
          <span className={billingCycle === 'annual' ? 'font-medium' : 'text-muted-foreground'}>
            Annual <span className="text-xs text-green-600 dark:text-green-400">(save ~17%)</span>
          </span>
        </div>

        <div className="mt-12 grid gap-8 md:grid-cols-2 lg:grid-cols-4" data-testid="plan-cards">
          {PLANS.map((plan) => {
            const isAnnual = billingCycle === 'annual';
            const price =
              plan.plan === null
                ? 0
                : isAnnual
                  ? plan.annualPrice
                  : plan.monthlyPrice;
            const period =
              plan.plan === null
                ? 'forever'
                : isAnnual
                  ? '/year'
                  : '/month';
            return (
            <Card
              key={plan.id}
              className={
                plan.popular
                  ? 'h-full border-2 border-blue-500 dark:border-blue-400'
                  : 'h-full'
              }
              data-testid={`plan-card-${plan.id}`}
            >
              <CardHeader>
                <div className="flex items-center justify-between">
                  <CardTitle>{plan.name}</CardTitle>
                  {plan.popular && <Badge>Popular</Badge>}
                </div>
                <CardDescription>{plan.description}</CardDescription>
              </CardHeader>
              <CardContent className="flex-1">
                <div className="mb-6">
                  <span className="text-4xl font-bold">
                    {plan.plan === null ? '$0' : `$${price}`}
                  </span>
                  <span className="text-gray-500">{period}</span>
                </div>
                <ul className="space-y-3">
                  {plan.features.map((feature) => (
                    <li key={feature} className="flex items-center gap-2 text-sm">
                      <Check className="h-4 w-4 text-green-500" />
                      {feature}
                    </li>
                  ))}
                </ul>
              </CardContent>
              <CardFooter className="mt-auto w-full">
                <Button
                  className="w-full"
                  variant={plan.popular ? 'default' : 'outline'}
                  onClick={() => handleSelectPlan(plan.plan)}
                  disabled={plan.plan !== null && checkoutOpen !== true}
                  data-testid={`select-${plan.id}`}
                >
                  {paidPlanLabel(plan.plan, checkoutOpen)}
                </Button>
              </CardFooter>
            </Card>
          );
          })}
        </div>

        <p
          className="mx-auto mt-8 max-w-2xl text-center text-sm text-muted-foreground"
          data-testid="pricing-terms-note"
        >
          Paid plans renew each month or year until you cancel. You can cancel at any time on your Billing
          page, and a first payment is refunded in full if you ask within 14 days. See the{' '}
          <a href="/terms#billing" className="font-medium underline">
            terms
          </a>
          .
        </p>

        {checkoutOpen !== false && (
        <div className="mx-auto mt-10 max-w-sm text-center" data-testid="coupon-section">
          <p className="mb-2 text-sm text-muted-foreground">Have a coupon code?</p>
          <div className="flex gap-2">
            <Input
              data-testid="input-coupon-code"
              placeholder="Enter coupon code"
              value={couponCode}
              onChange={(e) => {
                setCouponCode(e.target.value.toUpperCase());
                setCouponResult(null);
              }}
              onKeyDown={(e) => { if (e.key === 'Enter') void handleValidateCoupon(); }}
            />
            <Button
              variant="outline"
              onClick={() => void handleValidateCoupon()}
              disabled={validating || !couponCode.trim()}
              data-testid="button-apply-coupon"
            >
              {validating ? 'Checking...' : 'Apply'}
            </Button>
          </div>
          {couponResult && (
            <p
              className={`mt-2 text-sm ${couponResult.valid ? 'text-green-600' : 'text-red-600'}`}
              data-testid="coupon-result"
            >
              {couponResult.valid
                ? `Coupon applied: ${couponResult.discountLabel}`
                : couponResult.error}
            </p>
          )}
        </div>
        )}
      </div>
    </div>
  );
}
