import type { Metadata } from 'next';

/** The pricing page is a client component, so its title and canonical address live here. */
export const metadata: Metadata = {
  title: 'Pricing',
  description:
    'Scholarmancy plans: free for one student with email alerts. Paid plans, not open yet, add text alerts, longer history and up to five students.',
  alternates: { canonical: '/pricing' },
};

export default function PricingLayout({ children }: { children: React.ReactNode }): React.ReactElement {
  return <>{children}</>;
}
