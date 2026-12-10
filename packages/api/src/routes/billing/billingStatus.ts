import { Router, type Request, type Response } from 'express';

export interface IBillingStatusRouterDeps {
  /** Whether this server sells plans (`isCheckoutOpen`). */
  readonly checkoutOpen: boolean;
}

/**
 * GET /api/billing/status — public, no sign-in.
 *
 * The pricing page is public, so it cannot ask the signed-in billing routes whether plans
 * can be bought here. It answers on every server, with or without store keys, so a site
 * never offers a checkout its API would refuse.
 */
export function billingStatusRouter(deps: IBillingStatusRouterDeps): Router {
  const router = Router();
  router.get('/', (_req: Request, res: Response) => {
    res.json({ success: true, checkoutOpen: deps.checkoutOpen });
  });
  return router;
}
