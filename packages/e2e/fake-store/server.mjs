/**
 * Fake Noctusoft store for Playwright (local runs only; never deployed).
 *
 * It stands in for the store relay and the payment provider's hosted page, and follows the
 * store's contract (noctusoft-relay docs/api/store/README.md), not the app's assumptions:
 *
 * - `GET /buy/:store/:code` checks a signed buy link the way the relay does
 *   (store/buy-link.js) and sends the buyer to a payment page.
 * - The payment page has a "Pay" and a "Back" control. Both send the buyer to the link's one
 *   return address, as the provider's success and cancel addresses are the same.
 * - Paying records a subscription and delivers Noctusoft event v1 bodies to the app's
 *   callback, signed as the relay signs them (store/webhook.js, store/event-v1.js).
 * - `GET /entitlements`, `POST /subscriptions/:ref/cancel`, `.../change-plan` and
 *   `.../update-payment-method` answer in the relay's shapes.
 * - Like the real store, it has no guard against a second subscription for one buyer:
 *   that guard is the app's.
 *
 * A test can hold or drop one buyer's events (`POST /__admin/delivery`) to stand for the
 * seconds in which the store knows of a payment and the app does not.
 *
 * Run: FAKE_STORE_SIGNING_VALUE=... FAKE_STORE_API_KEY=... node fake-store/server.mjs
 */
import * as http from 'node:http';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const PORT = Number(process.env.FAKE_STORE_PORT || 2856);
const SIGNING_VALUE = process.env.FAKE_STORE_SIGNING_VALUE || '';
const API_KEY = process.env.FAKE_STORE_API_KEY || '';
const ALIAS = process.env.FAKE_STORE_ALIAS || 'scholarmancy-e2e';
const CALLBACK_URL =
  process.env.FAKE_STORE_CALLBACK_URL || 'http://localhost:2801/api/webhooks/noctusoft';
const PRODUCT_KEY = 'scholarmancy';
const MODE = 'test';
const PUBLIC_BASE = `http://127.0.0.1:${PORT}`;
/** The relay lets a test-mode store return a buyer to this machine. Nothing else is allowed here. */
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

if (!SIGNING_VALUE || !API_KEY) {
  console.error('fake store: FAKE_STORE_SIGNING_VALUE and FAKE_STORE_API_KEY are required');
  process.exit(1);
}

// ---------------------------------------------------------------------------
// Catalog: one key per plan and cycle, and a per-row code the app cannot parse
// (as on the real test row), so the app must name plans by key.
// ---------------------------------------------------------------------------

const PLANS = [
  { plan: 'starter', name: 'Starter', monthlyCents: 999, annualCents: 9999 },
  { plan: 'premium', name: 'Premium', monthlyCents: 1999, annualCents: 19999 },
  { plan: 'family', name: 'Family', monthlyCents: 4999, annualCents: 49999 },
];

const CATALOG = PLANS.flatMap((p) =>
  ['monthly', 'annual'].map((cycle) => ({
    key: `${p.plan}-${cycle}`,
    code: `NOCTU-SCHOLARMANCY-E2E-${p.plan.toUpperCase()}${cycle.toUpperCase()}`,
    kind: 'plan',
    name: `Scholarmancy E2E — ${p.name} (${cycle})`,
    cycle,
    amountCents: cycle === 'annual' ? p.annualCents : p.monthlyCents,
  }))
);

/** The relay finds an item by its key or its code. */
function findItem(codeOrKey) {
  return CATALOG.find((i) => i.key === codeOrKey || i.code === codeOrKey) ?? null;
}

// ---------------------------------------------------------------------------
// State (in memory; a restart forgets everything)
// ---------------------------------------------------------------------------

/** @type {Map<string, any>} checkout id -> checkout */
const checkouts = new Map();
/** @type {Map<string, string>} buy link nonce -> checkout id (a link reopens its checkout) */
const checkoutByNonce = new Map();
/** @type {Map<string, any>} subscription ref -> subscription */
const subscriptions = new Map();
/** @type {Map<string, 'deliver' | 'hold' | 'drop'>} buyer email -> what happens to their events */
const deliveryModes = new Map();
/** @type {Map<string, any[]>} buyer email -> events waiting for a release */
const heldEvents = new Map();
/** @type {any[]} every event this store produced and what became of it */
const deliveries = [];

const ref = (prefix) => `${prefix}_${randomBytes(9).toString('hex')}`;

// ---------------------------------------------------------------------------
// Buy link: a port of the relay's store/buy-link.js verifyBuyLink
// ---------------------------------------------------------------------------

function hmacHex(value, payload) {
  return createHmac('sha256', value).update(payload).digest('hex');
}

function equalHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  try {
    const left = Buffer.from(a, 'hex');
    const right = Buffer.from(b, 'hex');
    if (left.length !== right.length || left.length === 0) return false;
    return timingSafeEqual(left, right);
  } catch {
    return false;
  }
}

function canon(parts) {
  return parts.map((p) => (p == null ? '' : String(p))).join('|');
}

function verifyBuyLink(url) {
  try {
    const parsed = new URL(url, PUBLIC_BASE);
    const parts = parsed.pathname.split('/').filter(Boolean);
    if (parts[0] !== 'buy' || parts.length < 3) return { ok: false, reason: 'path' };
    const store = decodeURIComponent(parts[1]);
    const code = decodeURIComponent(parts[2]);
    const q = parsed.searchParams;
    const payload = {
      store,
      code,
      user: q.get('user') || '',
      email: q.get('email') || '',
      return: q.get('return') || '',
      qty: Number(q.get('qty') || 1),
      exp: Number(q.get('exp')),
      nonce: q.get('nonce') || '',
    };
    const mac = canon([
      'buy-link-v1',
      payload.store,
      payload.code,
      payload.user,
      payload.email,
      payload.return,
      payload.qty,
      payload.exp,
      payload.nonce,
    ]);
    if (!equalHex(q.get('sig') || '', hmacHex(SIGNING_VALUE, mac))) {
      return { ok: false, reason: 'sig' };
    }
    return { ok: true, payload };
  } catch {
    return { ok: false, reason: 'url' };
  }
}

function returnAllowed(url) {
  try {
    const u = new URL(String(url));
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    return LOCAL_HOSTS.has(u.hostname);
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// What the store holds for a buyer, and the views it answers with
// ---------------------------------------------------------------------------

function subscriptionOf(userId) {
  let found = null;
  for (const sub of subscriptions.values()) {
    if (sub.userId === userId) found = sub;
  }
  return found;
}

/** `GET /entitlements`, in the shape of the relay's ledger.neutralEntitlementsFor. */
function entitlementsFor(userId) {
  const sub = subscriptionOf(userId);
  const subscription = sub
    ? {
        ref: sub.ref,
        status: sub.status,
        planKey: sub.item.key,
        pendingPlanKey: null,
        cancelScheduled: sub.cancelScheduled,
        currentPeriodEnd: sub.currentPeriodEnd,
        trialEnd: null,
        canceledAt: sub.canceledAt,
        renewals: 0,
      }
    : null;
  return {
    userId,
    plan: sub ? sub.item.key : null,
    owns: {},
    active: !!subscription && subscription.status !== 'canceled',
    until: subscription
      ? subscription.cancelScheduled && subscription.canceledAt
        ? subscription.canceledAt
        : subscription.currentPeriodEnd
      : null,
    subscription,
    purchaseCount: sub ? 1 : 0,
    refundedCount: 0,
    partiallyRefundedCount: 0,
    disputedCount: 0,
  };
}

/** The relay's subscriptionView (store/routes.js). */
function subscriptionView(sub) {
  return {
    subscriptionRef: sub.ref,
    status: sub.status,
    planKey: sub.item.key,
    planCode: sub.item.code,
    pendingPlanKey: null,
    currentPeriodEnd: sub.currentPeriodEnd,
    billingStartsAt: null,
    trialEnd: null,
    cancelAtPeriodEnd: sub.cancelScheduled,
  };
}

function periodEnd(cycle, from = new Date()) {
  const end = new Date(from);
  if (cycle === 'annual') end.setUTCFullYear(end.getUTCFullYear() + 1);
  else end.setUTCMonth(end.getUTCMonth() + 1);
  return end.toISOString();
}

// ---------------------------------------------------------------------------
// Noctusoft event v1 (the relay's store/event-v1.js) and its delivery
// ---------------------------------------------------------------------------

function eventV1({
  type,
  sub = null,
  buyer,
  item = null,
  amountCents = null,
  checkoutId = null,
  paymentMethod = null,
}) {
  return {
    id: ref('rel_evt'),
    type,
    version: 1,
    store: ALIAS,
    product: PRODUCT_KEY,
    mode: MODE,
    occurredAt: new Date().toISOString(),
    buyer: { userId: buyer.userId ?? null, email: buyer.email ?? null },
    item: item
      ? { code: item.code, key: item.key, kind: item.kind, name: item.name, quantity: 1 }
      : null,
    money: {
      amountCents,
      currency: 'USD',
      refundedCents: 0,
      feeCents: null,
      discountCents: null,
      taxCents: null,
    },
    discount: null,
    refs: {
      orderId: null,
      // A subscription's started event names no payment (store README, "Refunds").
      paymentId: null,
      subscriptionId: sub ? sub.ref : null,
      refundId: null,
      disputeId: null,
      checkoutId,
      paymentMethodRef: null,
    },
    subscription: sub
      ? {
          status: sub.status,
          currentPeriodEnd: sub.currentPeriodEnd,
          trialEnd: null,
          cancelScheduled: sub.cancelScheduled,
          canceledAt: sub.canceledAt,
        }
      : null,
    refund: null,
    dispute: null,
    paymentMethod,
    seller: null,
    action: null,
    receipt: { url: null, pdfUrl: null },
    entitlements: buyer.userId ? entitlementsFor(buyer.userId) : {},
  };
}

/** The relay's signWebhook headers. */
function signedHeaders(body, event) {
  return {
    'content-type': 'application/json',
    'x-noctusoft-signature': hmacHex(SIGNING_VALUE, body),
    'x-relay-signature': createHmac('sha256', SIGNING_VALUE)
      .update(CALLBACK_URL + body)
      .digest('base64'),
    'x-noctusoft-event-type': event.type,
    'x-relay-event-id': event.id,
    'x-noctusoft-store': ALIAS,
  };
}

async function post(event) {
  const body = JSON.stringify(event);
  try {
    const res = await fetch(CALLBACK_URL, {
      method: 'POST',
      headers: signedHeaders(body, event),
      body,
    });
    return res.status;
  } catch {
    return 0;
  }
}

/** Deliver, hold or drop one event, by what a test asked for this buyer. */
async function emit(event) {
  const email = event.buyer.email ?? '';
  const mode = deliveryModes.get(email) ?? 'deliver';
  const record = {
    id: event.id,
    type: event.type,
    email,
    userId: event.buyer.userId,
    status: mode,
  };
  deliveries.push(record);
  if (mode === 'hold') {
    heldEvents.set(email, [...(heldEvents.get(email) ?? []), { event, record }]);
    return;
  }
  if (mode === 'drop') {
    record.status = 'dropped';
    return;
  }
  record.status = await post(event);
}

async function release(email) {
  const waiting = heldEvents.get(email) ?? [];
  heldEvents.delete(email);
  for (const { event, record } of waiting) {
    record.status = await post(event);
  }
  return waiting.map(({ record }) => record);
}

// ---------------------------------------------------------------------------
// HTTP plumbing
// ---------------------------------------------------------------------------

class RouteError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const escapeHtml = (value) =>
  String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

function sendJson(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

function sendHtml(res, status, title, inner) {
  res.writeHead(status, {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title></head>` +
      `<body><main><h1>Fake store (test only)</h1>${inner}</main></body></html>`
  );
}

function redirect(res, to) {
  res.writeHead(303, { location: to, 'cache-control': 'no-store' });
  res.end();
}

async function readJson(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const text = Buffer.concat(chunks).toString('utf8');
  if (!text) return {};
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

/** App-facing routes take the product's key, name the store row, and name a mode. */
function requireApp(req) {
  if (req.headers['x-api-key'] !== API_KEY) {
    throw new RouteError(401, 'UNAUTHORIZED', 'Unknown key.');
  }
  if (req.headers['x-test-store'] !== ALIAS) {
    throw new RouteError(404, 'NOT_FOUND', 'No such store.');
  }
  const mode = req.headers['x-store-mode'];
  if (mode !== undefined && mode !== 'test' && mode !== 'live') {
    throw new RouteError(422, 'INVALID_REQUEST', 'X-Store-Mode must be test or live.');
  }
  return mode === 'live' ? 'live' : 'test';
}

function subscriptionByRef(id) {
  const sub = subscriptions.get(decodeURIComponent(id));
  if (!sub) throw new RouteError(404, 'NOT_FOUND', 'No such subscription.');
  return sub;
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

/** GET /buy/:store/:code — the relay's public `buy` route. */
function handleBuy(req, res) {
  const link = verifyBuyLink(req.url);
  if (!link.ok) throw new RouteError(403, 'LINK_INVALID', 'This link is not valid.');
  const p = link.payload;
  if (p.store !== ALIAS) throw new RouteError(404, 'NOT_FOUND', 'No such store.');
  if (!Number.isFinite(p.exp) || p.exp * 1000 < Date.now()) {
    throw new RouteError(410, 'LINK_EXPIRED', 'This link has expired.');
  }
  if (!p.return || !returnAllowed(p.return)) {
    throw new RouteError(422, 'INVALID_REQUEST', 'This link has no allowed return address.');
  }
  if (!p.email) throw new RouteError(422, 'INVALID_REQUEST', 'This link has no buyer email.');
  const item = findItem(p.code);
  if (!item) throw new RouteError(404, 'NOT_FOUND', 'This item is not for sale.');

  // One link, one checkout: opening it again reopens the same payment page.
  let id = checkoutByNonce.get(p.nonce);
  if (!id) {
    id = ref('cs_fake');
    checkoutByNonce.set(p.nonce, id);
    checkouts.set(id, {
      id,
      buyer: { userId: p.user || null, email: p.email },
      item,
      returnUrl: p.return,
      status: 'open',
    });
  }
  redirect(res, `${PUBLIC_BASE}/pay/${id}`);
}

function checkoutById(id) {
  const checkout = checkouts.get(id);
  if (!checkout) throw new RouteError(404, 'NOT_FOUND', 'No such checkout.');
  return checkout;
}

/** GET /pay/:id — stands for the payment provider's hosted page. */
function handlePayPage(res, id) {
  const checkout = checkoutById(id);
  sendHtml(
    res,
    200,
    'Fake store checkout',
    `<p data-testid="fake-store-item">Subscribe to ${escapeHtml(checkout.item.name)}</p>` +
      `<p data-testid="fake-store-price">$${(checkout.item.amountCents / 100).toFixed(2)}</p>` +
      `<p data-testid="fake-store-buyer">${escapeHtml(checkout.buyer.email)}</p>` +
      `<form method="post" action="/pay/${escapeHtml(id)}">` +
      `<button type="submit" data-testid="fake-store-pay">Pay</button></form>` +
      // The provider's cancel address is the same return address: the address proves nothing.
      `<p><a href="${escapeHtml(checkout.returnUrl)}" data-testid="fake-store-back">Back</a></p>`
  );
}

/** POST /pay/:id — the buyer paid. */
async function handlePay(res, id) {
  const checkout = checkoutById(id);
  if (checkout.status === 'open') {
    checkout.status = 'paid';
    const sub = {
      ref: ref('ns_sub'),
      userId: checkout.buyer.userId,
      email: checkout.buyer.email,
      item: checkout.item,
      status: 'active',
      currentPeriodEnd: periodEnd(checkout.item.cycle),
      cancelScheduled: false,
      canceledAt: null,
    };
    subscriptions.set(sub.ref, sub);
    const about = { sub, buyer: checkout.buyer, item: checkout.item, checkoutId: checkout.id };
    // The order a real first payment arrives in on the test store.
    await emit(
      eventV1({
        type: 'wallet.method_added',
        buyer: checkout.buyer,
        paymentMethod: { brand: 'visa', last4: '4242', expMonth: 12, expYear: 2099 },
      })
    );
    await emit(
      eventV1({ ...about, type: 'subscription.started', amountCents: checkout.item.amountCents })
    );
    await emit(
      eventV1({ ...about, type: 'checkout.completed', amountCents: checkout.item.amountCents })
    );
    await emit(eventV1({ ...about, type: 'subscription.changed' }));
  }
  redirect(res, checkout.returnUrl);
}

/** POST /subscriptions/:ref/cancel — the relay's cancelSubscription. */
async function handleCancel(req, res, id) {
  requireApp(req);
  const sub = subscriptionByRef(id);
  const body = await readJson(req);
  const buyer = { userId: sub.userId, email: sub.email };
  if (body.atPeriodEnd !== false) {
    sub.cancelScheduled = true;
    sub.canceledAt = sub.currentPeriodEnd;
    await emit(eventV1({ type: 'subscription.changed', sub, buyer, item: sub.item }));
  } else {
    sub.status = 'canceled';
    sub.cancelScheduled = false;
    sub.canceledAt = new Date().toISOString();
    await emit(eventV1({ type: 'subscription.canceled', sub, buyer, item: sub.item }));
  }
  sendJson(res, 200, subscriptionView(sub));
}

/** POST /subscriptions/:ref/change-plan — the relay's swapPlan (this store changes plans now). */
async function handleChangePlan(req, res, id) {
  requireApp(req);
  const sub = subscriptionByRef(id);
  const body = await readJson(req);
  const planCode = String(body.plan || body.newPlan || '').trim();
  if (!planCode) throw new RouteError(422, 'INVALID_REQUEST', 'plan is required.');
  const item = findItem(planCode);
  if (!item) {
    throw new RouteError(422, 'INVALID_REQUEST', `No plan '${planCode}' is for sale in test mode.`);
  }
  const effective = body.effective || 'now';
  if (effective !== 'now') {
    throw new RouteError(422, 'CAPABILITY_UNSUPPORTED', 'This store changes plans immediately.');
  }
  sub.item = item;
  sub.currentPeriodEnd = periodEnd(item.cycle);
  await emit(
    eventV1({
      type: 'subscription.changed',
      sub,
      buyer: { userId: sub.userId, email: sub.email },
      item,
    })
  );
  sendJson(res, 200, { ...subscriptionView(sub), effective });
}

/** POST /subscriptions/:ref/update-payment-method — the relay's updateCard. */
async function handleUpdateCard(req, res, id) {
  requireApp(req);
  const sub = subscriptionByRef(id);
  const body = await readJson(req);
  const returnUrl = body.returnUrl || body.redirectUrl;
  if (!returnUrl) throw new RouteError(422, 'INVALID_REQUEST', 'returnUrl is required.');
  if (!returnAllowed(returnUrl)) {
    throw new RouteError(422, 'INVALID_REQUEST', 'returnUrl is not an allowed return address.');
  }
  const url = `${PUBLIC_BASE}/card/${encodeURIComponent(sub.ref)}?return=${encodeURIComponent(String(returnUrl))}`;
  sendJson(res, 200, { subscriptionRef: sub.ref, step: { kind: 'redirect', url } });
}

function handleCardPage(res, id, returnUrl) {
  const sub = subscriptionByRef(id);
  if (!returnAllowed(returnUrl)) {
    throw new RouteError(422, 'INVALID_REQUEST', 'This link has no allowed return address.');
  }
  sendHtml(
    res,
    200,
    'Fake store card',
    `<p data-testid="fake-store-card-for">${escapeHtml(sub.item.name)}</p>` +
      `<p><a href="${escapeHtml(returnUrl)}" data-testid="fake-store-card-done">Save card</a></p>`
  );
}

async function handleAdmin(req, res, url) {
  if (req.method === 'POST' && url.pathname === '/__admin/delivery') {
    const body = await readJson(req);
    const mode = body.mode;
    if (!body.email || (mode !== 'deliver' && mode !== 'hold' && mode !== 'drop')) {
      throw new RouteError(
        422,
        'INVALID_REQUEST',
        'email and mode (deliver, hold or drop) are required.'
      );
    }
    deliveryModes.set(String(body.email), mode);
    sendJson(res, 200, { email: body.email, mode });
    return;
  }
  if (req.method === 'POST' && url.pathname === '/__admin/release') {
    const body = await readJson(req);
    if (!body.email) throw new RouteError(422, 'INVALID_REQUEST', 'email is required.');
    deliveryModes.set(String(body.email), 'deliver');
    sendJson(res, 200, { released: await release(String(body.email)) });
    return;
  }
  if (req.method === 'GET' && url.pathname === '/__admin/deliveries') {
    const email = url.searchParams.get('email');
    sendJson(res, 200, { deliveries: deliveries.filter((d) => !email || d.email === email) });
    return;
  }
  if (req.method === 'GET' && url.pathname === '/__admin/subscriptions') {
    const email = url.searchParams.get('email');
    sendJson(res, 200, {
      subscriptions: [...subscriptions.values()]
        .filter((s) => !email || s.email === email)
        .map(subscriptionView),
    });
    return;
  }
  throw new RouteError(404, 'NOT_FOUND', 'No such admin route.');
}

async function route(req, res) {
  const url = new URL(req.url ?? '/', PUBLIC_BASE);
  const parts = url.pathname.split('/').filter(Boolean);
  const method = req.method ?? 'GET';

  if (method === 'GET' && url.pathname === '/') {
    sendJson(res, 200, { ok: true, store: ALIAS, mode: MODE });
    return;
  }
  if (parts[0] === '__admin') {
    await handleAdmin(req, res, url);
    return;
  }
  if (method === 'GET' && parts[0] === 'buy') {
    handleBuy(req, res);
    return;
  }
  if (parts[0] === 'pay' && parts.length === 2) {
    if (method === 'GET') {
      handlePayPage(res, parts[1]);
      return;
    }
    if (method === 'POST') {
      await handlePay(res, parts[1]);
      return;
    }
  }
  if (method === 'GET' && parts[0] === 'card' && parts.length === 2) {
    handleCardPage(res, parts[1], url.searchParams.get('return') ?? '');
    return;
  }
  if (method === 'GET' && url.pathname === '/entitlements') {
    const mode = requireApp(req);
    const userId = String(url.searchParams.get('userId') || '').trim();
    if (!userId) throw new RouteError(422, 'INVALID_REQUEST', 'userId is required.');
    // A test purchase never shows in live mode.
    const answer = entitlementsFor(mode === 'test' ? userId : '');
    sendJson(res, 200, { ...answer, userId });
    return;
  }
  if (method === 'POST' && parts[0] === 'subscriptions' && parts.length === 3) {
    if (parts[2] === 'cancel') {
      await handleCancel(req, res, parts[1]);
      return;
    }
    if (parts[2] === 'change-plan') {
      await handleChangePlan(req, res, parts[1]);
      return;
    }
    if (parts[2] === 'update-payment-method') {
      await handleUpdateCard(req, res, parts[1]);
      return;
    }
  }
  throw new RouteError(404, 'NOT_FOUND', 'No such route.');
}

const server = http.createServer((req, res) => {
  route(req, res).catch((err) => {
    if (err instanceof RouteError) {
      sendJson(res, err.status, { error: err.message, code: err.code });
      return;
    }
    console.error('fake store: request failed', err);
    sendJson(res, 500, { error: 'The fake store failed.', code: 'INTERNAL' });
  });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`fake store listening on ${PUBLIC_BASE} (store ${ALIAS}, ${MODE} mode)`);
});
