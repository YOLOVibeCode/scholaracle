import type { Metadata } from 'next';
import HomePage from './_home/HomePage';
import { SEO_DESCRIPTION, SEO_TITLE, jsonLdScript, softwareApplicationJsonLd } from '@/lib/seo';

/**
 * The home page. The page itself is a client component (./_home/HomePage), which cannot export
 * metadata, so this server page carries the title, description, canonical address and the
 * schema.org data, and renders it.
 */
export const metadata: Metadata = {
  title: { absolute: SEO_TITLE },
  description: SEO_DESCRIPTION,
  alternates: { canonical: '/' },
  openGraph: {
    type: 'website',
    siteName: 'Scholarmancy',
    title: SEO_TITLE,
    description: SEO_DESCRIPTION,
    url: '/',
  },
  twitter: {
    card: 'summary',
    title: SEO_TITLE,
    description: SEO_DESCRIPTION,
  },
};

export default function Page(): React.ReactElement {
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLdScript(softwareApplicationJsonLd()) }}
      />
      <HomePage />
    </>
  );
}
