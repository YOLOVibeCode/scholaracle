import type { BillingCycle, SubscriptionPlan } from '@scholaracle/database';

type PaidPlan = Exclude<SubscriptionPlan, 'free'>;

const PAID_PLANS: readonly PaidPlan[] = ['starter', 'premium', 'family', 'enterprise'];
const CYCLES: readonly BillingCycle[] = ['monthly', 'annual'];

/**
 * The item code the first store row gave each plan. Other rows of the product (the test
 * site's) carry other codes, so codes are only read from events, never sent.
 */
const CODE_PREFIX = 'NOCTU-SCHOLARMANCY';

function catalogKey(plan: PaidPlan, billingCycle: BillingCycle): string {
  return `${plan}-${billingCycle}`;
}

function itemCode(plan: PaidPlan, billingCycle: BillingCycle): string {
  return `${CODE_PREFIX}-${plan}-${billingCycle}`.toUpperCase();
}

/**
 * The store catalog key of a plan + cycle (`starter-monthly`). Every store row of this
 * product has the same keys, and the store finds an item by its key or its code, so a buy
 * link or plan change that names the key works on the production row and the test row alike.
 */
export function resolveStoreSku(plan: SubscriptionPlan, billingCycle: BillingCycle): string {
  if (plan === 'free') {
    throw new Error('Free plan has no store SKU');
  }
  return catalogKey(plan, billingCycle);
}

/**
 * The plan + cycle a store item stands for. Accepts the catalog key (`starter-monthly`)
 * or the first row's item code (`NOCTU-SCHOLARMANCY-STARTER-MONTHLY`), in any letter case.
 */
export function planFromStoreSku(
  sku: string | null | undefined
): { plan: SubscriptionPlan; billingCycle: BillingCycle } | null {
  if (!sku) return null;
  const wanted = sku.toUpperCase();
  for (const plan of PAID_PLANS) {
    for (const billingCycle of CYCLES) {
      if (
        wanted === catalogKey(plan, billingCycle).toUpperCase() ||
        wanted === itemCode(plan, billingCycle)
      ) {
        return { plan, billingCycle };
      }
    }
  }
  return null;
}
