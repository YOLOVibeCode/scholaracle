export type BillingCycle = 'monthly' | 'annual';

/**
 * A plan's bullets name only what the product does today. Plans differ by how many students
 * they cover and by text alerts; everything else below is the same on every plan.
 */
const ON_EVERY_PLAN = ['Canvas, Aeries and Skyward', 'Sharing with co-parents'] as const;

export const PURCHASABLE_PLANS = [
  {
    id: 'starter',
    name: 'Starter',
    monthlyPrice: 9.99,
    annualPrice: 99.99,
    students: 1,
    description: 'One student — just $9.99/month',
    features: ['1 student', 'Email and text alerts', ...ON_EVERY_PLAN] as const,
    plan: 'starter' as const,
    popular: true,
  },
  {
    id: 'premium',
    name: 'Premium',
    monthlyPrice: 19.99,
    annualPrice: 199.99,
    students: 2,
    // No "$9.99 each" here: two students at $19.99 is not 2 x $9.99. See planCatalog.test.ts.
    description: 'Two students on one plan',
    features: ['2 students', 'Email and text alerts', ...ON_EVERY_PLAN] as const,
    plan: 'premium' as const,
    popular: false,
  },
  {
    id: 'family',
    name: 'Family',
    monthlyPrice: 49.99,
    annualPrice: 499.99,
    students: 5,
    description: 'Five students on one plan',
    features: ['5 students', 'Email and text alerts', ...ON_EVERY_PLAN] as const,
    plan: 'family' as const,
    popular: false,
  },
] as const;

export const PRICING_PAGE_PLANS = [
  {
    id: 'free',
    name: 'Free',
    monthlyPrice: 0,
    annualPrice: 0,
    students: 1,
    description: 'One student, with email alerts',
    features: ['1 student', 'Email alerts', ...ON_EVERY_PLAN] as const,
    plan: null as string | null,
    popular: false,
  },
  ...PURCHASABLE_PLANS,
] as const;
