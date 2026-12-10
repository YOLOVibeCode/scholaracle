/**
 * What the fake Noctusoft store, the local API and the purchase spec share.
 *
 * These are fixtures for servers that run only on the test machine. They are not credentials:
 * the fake store accepts them and nothing else does.
 */
export const FAKE_STORE = {
  port: 2856,
  url: 'http://127.0.0.1:2856',
  alias: 'scholarmancy-e2e',
  apiKey: 'e2e-fake-store-key',
  signingValue: 'e2e-fake-store-signing-value',
} as const;

/** Environment for `fake-store/server.mjs`. */
export const FAKE_STORE_SERVER_ENV = [
  `FAKE_STORE_PORT=${FAKE_STORE.port}`,
  `FAKE_STORE_ALIAS=${FAKE_STORE.alias}`,
  `FAKE_STORE_API_KEY=${FAKE_STORE.apiKey}`,
  `FAKE_STORE_SIGNING_VALUE=${FAKE_STORE.signingValue}`,
  'FAKE_STORE_CALLBACK_URL=http://localhost:2801/api/webhooks/noctusoft',
].join(' ');

/**
 * Environment that points the local API at the fake store, in test mode, and lets it sell:
 * holding store keys is not enough, a server sells only with BILLING_CHECKOUT_OPEN=true.
 */
export const FAKE_STORE_API_ENV = [
  'BILLING_CHECKOUT_OPEN=true',
  `RELAY_URL=${FAKE_STORE.url}`,
  `RELAY_STORE_ALIAS=${FAKE_STORE.alias}`,
  `RELAY_API_KEY=${FAKE_STORE.apiKey}`,
  `RELAY_WEBHOOK_SECRET=${FAKE_STORE.signingValue}`,
  'RELAY_STORE_MODE=test',
].join(' ');
