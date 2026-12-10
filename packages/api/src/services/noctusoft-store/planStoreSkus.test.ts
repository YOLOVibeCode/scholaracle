import { planFromStoreSku, resolveStoreSku } from './planStoreSkus';

describe('resolveStoreSku', () => {
  it('names the catalog key, which every store row of the product shares', () => {
    expect(resolveStoreSku('starter', 'monthly')).toBe('starter-monthly');
    expect(resolveStoreSku('premium', 'annual')).toBe('premium-annual');
  });

  it('never sends an item code: the test row has other codes than the production row', () => {
    for (const plan of ['starter', 'premium', 'family', 'enterprise'] as const) {
      for (const billingCycle of ['monthly', 'annual'] as const) {
        expect(resolveStoreSku(plan, billingCycle)).not.toMatch(/NOCTU/i);
      }
    }
  });

  it('throws for free plan', () => {
    expect(() => resolveStoreSku('free', 'monthly')).toThrow(/Free plan/);
  });
});

describe('planFromStoreSku', () => {
  it('reads an item code', () => {
    expect(planFromStoreSku('NOCTU-SCHOLARMANCY-FAMILY-ANNUAL')).toEqual({
      plan: 'family',
      billingCycle: 'annual',
    });
  });

  it('reads a catalog key', () => {
    expect(planFromStoreSku('starter-monthly')).toEqual({
      plan: 'starter',
      billingCycle: 'monthly',
    });
  });

  it('round-trips every plan and cycle', () => {
    for (const plan of ['starter', 'premium', 'family', 'enterprise'] as const) {
      for (const billingCycle of ['monthly', 'annual'] as const) {
        expect(planFromStoreSku(resolveStoreSku(plan, billingCycle))).toEqual({
          plan,
          billingCycle,
        });
      }
    }
  });

  it('reads either form in any letter case', () => {
    expect(planFromStoreSku('Premium-Annual')).toEqual({ plan: 'premium', billingCycle: 'annual' });
    expect(planFromStoreSku('noctu-scholarmancy-premium-annual')).toEqual({
      plan: 'premium',
      billingCycle: 'annual',
    });
  });

  it("does not read the test row's own item codes: those events are read by key", () => {
    expect(planFromStoreSku('NOCTU-SCHOLARMANCY-UAT-STARTERMONTHLY')).toBeNull();
  });

  it('returns null for an unknown or missing sku', () => {
    expect(planFromStoreSku('NOCTU-OTHER-THING')).toBeNull();
    expect(planFromStoreSku(null)).toBeNull();
  });
});
