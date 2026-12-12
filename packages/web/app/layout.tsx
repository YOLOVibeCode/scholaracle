import type { Metadata, Viewport } from 'next';
import { Geist, Geist_Mono } from 'next/font/google';
import { Providers } from './providers';
import { TrakletDevWidget } from '@/components/TrakletDevWidget';
import { NoctusoftFeedbackWidget } from '@/components/NoctusoftFeedbackWidget';
import { VisitorCounter } from '@/components/VisitorCounter';
import { SITE_URL } from '@/lib/seo';
import './globals.css';

const geistSans = Geist({
  variable: '--font-geist-sans',
  subsets: ['latin'],
});

const geistMono = Geist_Mono({
  variable: '--font-geist-mono',
  subsets: ['latin'],
});

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: 'Scholarmancy',
    template: '%s | Scholarmancy',
  },
  icons: {
    icon: [
      { url: '/favicon.ico' },
      { url: '/favicon-16.png', sizes: '16x16', type: 'image/png' },
      { url: '/favicon-32.png', sizes: '32x32', type: 'image/png' },
      { url: '/favicon.png', sizes: '48x48', type: 'image/png' },
    ],
    apple: '/logo.png',
  },
  description:
    'AI-powered parenting assistant for academic success. Track grades, assignments, and deadlines in one place.',
  keywords: [
    'education',
    'grades',
    'assignments',
    'parenting',
    'student tracking',
    'LMS',
    'academic alerts',
  ],
  openGraph: {
    title: 'Scholarmancy',
    description:
      'Track your student\u2019s academic progress, get proactive alerts, and stay on top of assignments and deadlines.',
    siteName: 'Scholarmancy',
    type: 'website',
  },
  twitter: {
    card: 'summary',
    title: 'Scholarmancy',
    description: 'AI-powered parenting assistant for academic success.',
  },
  applicationName: 'Scholarmancy',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>): React.ReactElement {
  return (
    <html lang="en">
      <body className={`${geistSans.variable} ${geistMono.variable} antialiased`}>
        <Providers>{children}</Providers>
        <TrakletDevWidget />
        <NoctusoftFeedbackWidget />
        <VisitorCounter />
      </body>
    </html>
  );
}
