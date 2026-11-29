# Fake portal (Aeries + Skyward)

Implementation: [`scripts/fake-portal-server.mjs`](../../../scripts/fake-portal-server.mjs) (Node `http`, strict CSP, credentials `demo` / `demo`).

Shared HTML and expected counts: `@scholaracle/scraper-core` → `src/fixtures/fakePortalM402.ts`.

## Run

```bash
pnpm --filter @scholaracle/contracts build
pnpm --filter @scholaracle/logger build
pnpm --filter @scholaracle/scraper-core build
FAKE_PORTAL_STRICT_CSP=1 FAKE_PORTAL_PORT=2855 node scripts/fake-portal-server.mjs
```

## Playwright

From `packages/e2e`:

```bash
pnpm run test:fake-portal
```

## Sign-in scenarios (admin)

While the server runs, `POST /__admin/sign-in` accepts form fields (default credentials stay `demo` / `demo` until you change password):

| Field | Values | Effect |
| --- | --- | --- |
| `password` | any non-empty string | Portal accepts this password instead of `demo` |
| `twoStep` | `on` / `off` | Aeries login only: username + **Next** before password (password section uses the `hidden` attribute, not inline styles, so strict CSP still hides it until Next) |
| `askCode` | `on` / `off` | After a good password, show one-time code step |
| `demandNewPassword` | `on` / `off` | After password (and code if enabled), force a new password once |

Security code for the fake portal: **`123456`**.

`GET` or `POST /__admin/sign-in` returns JSON of the toggles (never the password). Example:

```bash
curl -s -X POST http://127.0.0.1:2855/__admin/sign-in -d askCode=on
```

`POST /__admin/reset` restores default password `demo` and turns all switches off:

```bash
curl -s -X POST http://127.0.0.1:2855/__admin/reset
```

Logic and HTML builders live in `packages/scraper-core/src/fixtures/fakePortalSignIn.ts` (loaded from `dist/fixtures/fakePortalSignIn.js` by the server).
