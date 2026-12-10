import {
  isCheckoutOpen,
  isNoctusoftBillingEnabled,
  resolveNoctusoftStoreConfig,
} from './resolveNoctusoftStoreConfig';

describe('resolveNoctusoftStoreConfig', () => {
  it('returns null when relay keys are missing', () => {
    expect(resolveNoctusoftStoreConfig({})).toBeNull();
    expect(isNoctusoftBillingEnabled({})).toBe(false);
  });

  it('parses full config with defaults', () => {
    const cfg = resolveNoctusoftStoreConfig({
      RELAY_API_KEY: 'nsk_x',
      RELAY_WEBHOOK_SECRET: 'whsec',
      RELAY_STORE_ALIAS: 'scholarmancy-dev',
      RELAY_STORE_MODE: 'test',
    });
    expect(cfg).toMatchObject({
      baseUrl: 'https://store.noctusoft.com',
      apiKey: 'nsk_x',
      storeAlias: 'scholarmancy-dev',
      storeMode: 'test',
    });
  });
});

describe('isCheckoutOpen', () => {
  const storeKeys = {
    RELAY_API_KEY: 'nsk_x',
    RELAY_WEBHOOK_SECRET: 'whsec',
    RELAY_STORE_ALIAS: 'scholarmancy-uat',
  };

  it('is closed on a server that has the store keys but no go-ahead', () => {
    expect(isCheckoutOpen(storeKeys)).toBe(false);
  });

  it('opens only for the exact value "true"', () => {
    expect(isCheckoutOpen({ ...storeKeys, BILLING_CHECKOUT_OPEN: 'true' })).toBe(true);
    for (const value of ['1', 'yes', 'TRUE', 'false', '']) {
      expect(isCheckoutOpen({ ...storeKeys, BILLING_CHECKOUT_OPEN: value })).toBe(false);
    }
  });

  it('stays closed without the store keys, whatever the switch says', () => {
    expect(isCheckoutOpen({ BILLING_CHECKOUT_OPEN: 'true' })).toBe(false);
  });
});
