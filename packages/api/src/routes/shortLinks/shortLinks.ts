import { Router, type Request, type Response } from 'express';
import type { Db } from 'mongodb';
import { NotFoundError, type IShortLinkResolveResponse } from '@scholaracle/contracts';
import { asyncHandler } from '../../middleware/asyncHandler';
import {
  MemoryRateLimiter,
  rateLimitMiddleware,
  type IRateLimiter,
} from '../../middleware/rateLimit';
import { ShortLinkResolver } from '../../services/shortLinks/ShortLinkResolver';

/** Taps per visitor address per minute. A person taps a few links; a code guesser taps many. */
export const SHORT_LINK_RESOLVE_LIMIT = { windowMs: 60_000, max: 30 } as const;

export interface IShortLinksRouterConfig {
  readonly database: Db;
  /** Web origin, for the sign-in issuer. */
  readonly baseUrl: string;
  readonly resolver?: Pick<ShortLinkResolver, 'resolve'>;
  readonly limiter?: IRateLimiter;
  readonly rateLimit?: { readonly windowMs: number; readonly max: number };
}

/**
 * Public short-link resolution, for the web's `/s/<code>` route (no auth: the code is the
 * credential, and it is 10 random base62 characters).
 *
 * GET /:code/resolve → 200 `{ redirect }` | 404 unknown or expired | 429 too many taps.
 * Never cached: a sign-in answer carries a one-time token.
 */
export function shortLinksRouter(config: IShortLinksRouterConfig): Router {
  const router = Router();
  const resolver =
    config.resolver ??
    new ShortLinkResolver({ database: config.database, baseUrl: config.baseUrl });
  const limit = config.rateLimit ?? SHORT_LINK_RESOLVE_LIMIT;

  router.get(
    '/:code/resolve',
    rateLimitMiddleware({
      limiter: config.limiter ?? new MemoryRateLimiter(),
      windowMs: limit.windowMs,
      max: limit.max,
      keyPrefix: 'short-links:resolve',
    }),
    asyncHandler(async (req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'no-store');
      const resolved = await resolver.resolve(String(req.params['code'] ?? ''));
      if (resolved === null) {
        throw new NotFoundError('This link is not valid any more.');
      }
      res.status(200).json(resolved satisfies IShortLinkResolveResponse);
    })
  );

  return router;
}
