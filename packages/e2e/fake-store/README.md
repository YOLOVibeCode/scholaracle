# Fake Noctusoft store

A stand-in for the Noctusoft store and the payment provider's hosted page, for local Playwright runs. It never runs against a deployed server and holds no real key.

Implementation: [`server.mjs`](./server.mjs) (Node `http`, in memory). Shared settings: [`settings.ts`](./settings.ts).

It follows the store's contract, not the app's assumptions:

| Route                                            | What it does                                                                                                                                                         |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /buy/:store/:code`                          | Checks the signed buy link as the relay does (signature, expiry, return address, item), then opens the payment page. A changed link answers 403, an expired one 410. |
| `GET /pay/:id`                                   | The payment page: **Pay** and **Back**. Both send the buyer to the link's one return address.                                                                        |
| `POST /pay/:id`                                  | Records a subscription, delivers signed Noctusoft event v1 bodies to the API's `/api/webhooks/noctusoft`, then returns the buyer.                                    |
| `GET /entitlements?userId=`                      | What the store holds for the buyer, in the relay's shape.                                                                                                            |
| `POST /subscriptions/:ref/cancel`                | Cancels at the end of the period and sends `subscription.changed`.                                                                                                   |
| `POST /subscriptions/:ref/change-plan`           | Changes the plan now and sends `subscription.changed`.                                                                                                               |
| `POST /subscriptions/:ref/update-payment-method` | Answers with a card page that returns the buyer.                                                                                                                     |

Like the real store, it does not stop one buyer from subscribing twice. That guard belongs to the app.

Refunds are not modelled: what a refund does to a plan is not decided yet.

## Holding a buyer's events

The store learns of a payment before its event reaches the app. A test can reproduce that gap for one buyer:

| Call                                                                          | Effect                                                      |
| ----------------------------------------------------------------------------- | ----------------------------------------------------------- |
| `POST /__admin/delivery` `{ "email", "mode": "hold" \| "drop" \| "deliver" }` | Hold, drop or deliver that buyer's events from now on.      |
| `POST /__admin/release` `{ "email" }`                                         | Deliver the held events in order and go back to delivering. |
| `GET /__admin/deliveries?email=`                                              | Every event for the buyer and the status the API answered.  |
| `GET /__admin/subscriptions?email=`                                           | The buyer's subscriptions as the store holds them.          |

## Run

Playwright starts it in local mode (`playwright.config.ts`, `webServer`), and starts the local API with the store settings and `BILLING_CHECKOUT_OPEN=true` (`settings.ts`): a server with store keys still does not sell until that switch is on. By hand, from `packages/e2e`:

```bash
FAKE_STORE_SIGNING_VALUE=e2e-fake-store-signing-value FAKE_STORE_API_KEY=e2e-fake-store-key node fake-store/server.mjs
```

The spec that uses it: `tests/20-purchase.spec.ts` (`--project=purchase`).
