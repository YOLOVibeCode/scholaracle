import Link from 'next/link';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

export const metadata = {
  title: 'Terms of Service',
  alternates: { canonical: '/terms' },
  description: 'Scholarmancy terms of service and conditions of use.',
};

export default function TermsPage() {
  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-900">
      <div className="mx-auto max-w-3xl px-4 py-12">
        <Card>
          <CardHeader>
            <CardTitle className="text-2xl">Terms of Service</CardTitle>
            <CardDescription>
              Last updated: December 16, 2026 · Scholarmancy is operated by Noctusoft, Inc.
              (https://noctusoft.com)
            </CardDescription>
          </CardHeader>
          <CardContent className="prose prose-gray dark:prose-invert max-w-none space-y-6">
            <section>
              <h2 className="text-lg font-semibold">1. Acceptance of Terms</h2>
              <p className="text-sm text-gray-600 dark:text-gray-400">
                By accessing or using Scholarmancy (&quot;the Service&quot;), you agree to be bound by these Terms of Service.
                If you do not agree, do not use the Service.
              </p>
            </section>

            <section>
              <h2 className="text-lg font-semibold">2. Description of Service</h2>
              <p className="text-sm text-gray-600 dark:text-gray-400">
                Scholarmancy is an AI-powered parenting assistant for academic success. The Service includes the
                Scholarmancy website, iOS app, and Android app. It helps parents track student progress, receive
                alerts about assignments and deadlines, and get personalized recommendations. Notifications may
                be delivered via email, push notification, and, if you opt in, via SMS text message.
              </p>
            </section>

            <section>
              <h2 className="text-lg font-semibold">3. Account and Registration</h2>
              <p className="text-sm text-gray-600 dark:text-gray-400">
                You must provide accurate information when creating an account. You may register with email and
                password or with Sign in with Apple, Google, or Microsoft. You are responsible for maintaining
                the security of your credentials. By registering, you represent that you are at least 18 years
                of age or have parental consent. You may delete your account at any time at{' '}
                <Link href="/delete-account" className="font-medium text-blue-600 hover:underline dark:text-blue-400">
                  scholarmancy.com/delete-account
                </Link>
                .
              </p>
            </section>

            <section id="sms">
              <h2 className="text-lg font-semibold">4. Scholarmancy SMS Program</h2>
              <p className="text-sm text-gray-600 dark:text-gray-400">
                The Scholarmancy SMS program sends grade and assignment alerts and sign-in links to parents who
                opt in on our registration or account settings pages by checking the SMS consent box and providing
                a mobile number. A co-parent or guardian added by another parent gets no texts until they open the
                opt-in link that parent shares, enter their own mobile number, and check the same box. Texts are
                optional and not required to use the Service. See{' '}
                <Link href="/sms" className="font-medium text-blue-600 hover:underline dark:text-blue-400">
                  scholarmancy.com/sms
                </Link>
                . Message frequency varies. Message and data rates may apply. Reply STOP to opt
                out; reply HELP for help. For support, email{' '}
                <Link
                  href="mailto:support@scholarmancy.com"
                  className="font-medium text-blue-600 hover:underline dark:text-blue-400"
                >
                  support@scholarmancy.com
                </Link>
                . Carriers are not liable for delayed or undelivered messages.
              </p>
            </section>

            <section id="billing">
              <h2 className="text-lg font-semibold">5. Paid Plans, Renewal and Refunds</h2>
              <p className="text-sm text-gray-600 dark:text-gray-400">
                Scholarmancy has a free plan and paid plans. What each plan includes and what it costs are
                shown on the{' '}
                <Link href="/pricing" className="font-medium text-blue-600 hover:underline dark:text-blue-400">
                  pricing page
                </Link>{' '}
                when you buy. Paid plans are bought on the website and paid for in advance, by the month or by
                the year. Payment is taken by the Noctusoft Store, which Noctusoft, Inc. runs, through its
                payment processor. Scholarmancy does not receive or keep your card number. Any tax that applies
                is shown before you pay.
              </p>
              <ul className="mt-3 list-disc space-y-2 pl-5 text-sm text-gray-600 dark:text-gray-400">
                <li>
                  <strong>Renewal.</strong> A paid plan renews by itself at the end of each month or year, at
                  the price then shown for that plan, and your payment method is charged again, until you
                  cancel.
                </li>
                <li>
                  <strong>Cancelling.</strong> You can cancel at any time on the Billing page of your account.
                  The plan stays active until the end of the period you have already paid for. After that you
                  are not charged again and the account moves to the free plan.
                </li>
                <li>
                  <strong>Refunds.</strong> If you ask within 14 days of your first payment for a plan, we
                  refund that payment in full. A yearly plan has the same 14 days after each yearly renewal.
                  Monthly renewals are not refunded; cancel before the renewal date to stop the next one. To
                  ask for a refund, email{' '}
                  <a
                    href="mailto:support@scholarmancy.com"
                    className="font-medium text-blue-600 hover:underline dark:text-blue-400"
                  >
                    support@scholarmancy.com
                  </a>{' '}
                  from the email address on the account. A refund ends the paid plan at once.
                </li>
                <li>
                  <strong>Failed payments.</strong> If a renewal payment does not go through, the paid plan
                  ends and the account moves to the free plan. You can buy a plan again at any time.
                </li>
                <li>
                  <strong>Price changes.</strong> If the price of your plan changes, we email you at least 30
                  days before the new price applies to a renewal, so you can cancel first.
                </li>
              </ul>
            </section>

            <section>
              <h2 className="text-lg font-semibold">6. Acceptable Use</h2>
              <p className="text-sm text-gray-600 dark:text-gray-400">
                You agree not to misuse the Service, including by circumventing security, scraping data without
                permission, or using the Service for unlawful purposes. We may suspend or terminate accounts that
                violate these terms.
              </p>
            </section>

            <section>
              <h2 className="text-lg font-semibold">7. Intellectual Property</h2>
              <p className="text-sm text-gray-600 dark:text-gray-400">
                Scholarmancy and its content, features, and functionality are owned by us and are protected by
                copyright and other intellectual property laws.
              </p>
            </section>

            <section>
              <h2 className="text-lg font-semibold">8. Limitation of Liability</h2>
              <p className="text-sm text-gray-600 dark:text-gray-400">
                The Service is provided &quot;as is.&quot; We are not liable for indirect, incidental, or consequential
                damages. Our liability is limited to the amount you paid for the Service in the twelve months
                prior to the claim.
              </p>
            </section>

            <section>
              <h2 className="text-lg font-semibold">9. Changes</h2>
              <p className="text-sm text-gray-600 dark:text-gray-400">
                We may update these terms from time to time. Continued use of the Service after changes
                constitutes acceptance of the updated terms.
              </p>
            </section>

            <section>
              <h2 className="text-lg font-semibold">10. Contact</h2>
              <p className="text-sm text-gray-600 dark:text-gray-400">
                For questions about these terms, visit our{' '}
                <Link href="/support" className="font-medium text-blue-600 hover:underline dark:text-blue-400">
                  support page
                </Link>
                .
              </p>
            </section>

            <div className="pt-6">
              <Link
                href="/"
                className="text-sm font-medium text-blue-600 hover:underline dark:text-blue-400"
              >
                ← Back to Scholarmancy
              </Link>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
