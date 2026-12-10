import { extractHostname } from '../utils/urlNormalize';
import { planWebsiteOrigin } from '../utils/websiteUrl';

/**
 * Canonical public URLs Apple Review and TestFlight must open without a session.
 * Always the production website, whatever API the build talks to.
 */
export const STORE_LEGAL_URLS = {
  privacy: 'https://scholarmancy.com/privacy',
  terms: 'https://scholarmancy.com/terms',
  support: 'https://scholarmancy.com/support',
  deleteAccount: 'https://scholarmancy.com/delete-account',
  marketing: 'https://scholarmancy.com',
} as const;

/** Where plans live on the web for this build (the app has no in-app purchase). */
export interface IPlanWebLinks {
  /** The host both pages are on, as the link labels name it (`scholarmancy.com`). */
  readonly host: string;
  /** The plans page. */
  readonly pricing: string;
  /** The billing page, to manage an existing plan. */
  readonly billing: string;
}

/**
 * The plan pages on the website that goes with the API this build talks to, so a test build
 * opens the test website and a production build opens scholarmancy.com (planWebsiteOrigin).
 * Pass the API base URL the app is using: `apiClient.baseUrlValue`.
 * Shown on iOS to US-locale devices only (canLinkToWebPlans).
 */
export function planWebLinks(apiBaseUrl: string): IPlanWebLinks {
  const origin = planWebsiteOrigin(apiBaseUrl);
  return {
    host: extractHostname(origin),
    pricing: `${origin}/pricing`,
    billing: `${origin}/dashboard/billing`,
  };
}
