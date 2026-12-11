import type { MetadataRoute } from 'next';
import { headers } from 'next/headers';
import { requestHost, robotsFor } from '@/lib/seo';

/** Open on scholarmancy.com, closed on the test, dev and Railway hosts (see lib/seo.ts). */
export default async function robots(): Promise<MetadataRoute.Robots> {
  return robotsFor(requestHost(await headers()));
}
