export interface INoctusoftStoreConfig {
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly webhookSecret: string;
  readonly storeAlias: string;
  readonly storeMode: 'test' | 'live';
}

/**
 * The store mode this environment trades in: RELAY_STORE_MODE when set,
 * otherwise live in production and test everywhere else.
 */
export function resolveStoreMode(env: NodeJS.ProcessEnv = process.env): 'test' | 'live' {
  const explicit = env['RELAY_STORE_MODE'];
  if (explicit === 'live' || explicit === 'test') {
    return explicit;
  }
  return env['NODE_ENV'] === 'production' ? 'live' : 'test';
}

/** Reads Noctusoft store relay env; throws when required billing keys are missing. */
export function resolveNoctusoftStoreConfig(
  env: NodeJS.ProcessEnv = process.env
): INoctusoftStoreConfig | null {
  const apiKey = env['RELAY_API_KEY'];
  const webhookSecret = env['RELAY_WEBHOOK_SECRET'];
  const storeAlias = env['RELAY_STORE_ALIAS'];
  if (!apiKey || !webhookSecret || !storeAlias) {
    return null;
  }
  const baseUrl = (env['RELAY_URL'] ?? 'https://store.noctusoft.com').replace(/\/$/, '');
  return {
    baseUrl,
    apiKey,
    webhookSecret,
    storeAlias,
    storeMode: resolveStoreMode(env),
  };
}

/**
 * Whether this server sells plans. Closed unless BILLING_CHECKOUT_OPEN is exactly "true"
 * and the store keys are set, so a server that has the keys but no go-ahead (production
 * before go-live) cannot send a buyer to a checkout that will not take their card.
 */
export function isCheckoutOpen(env: NodeJS.ProcessEnv = process.env): boolean {
  return env['BILLING_CHECKOUT_OPEN'] === 'true' && resolveNoctusoftStoreConfig(env) !== null;
}

/** True when checkout + billing routes can be mounted. */
export function isNoctusoftBillingEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const cfg = resolveNoctusoftStoreConfig(env);
  return cfg !== null;
}
