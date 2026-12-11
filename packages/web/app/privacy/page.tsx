import Link from 'next/link';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

export const metadata = {
  title: 'Privacy Policy',
  alternates: { canonical: '/privacy' },
  description: 'Scholarmancy privacy policy — how we collect, use, and protect your data.',
};

export default function PrivacyPage() {
  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-900">
      <div className="mx-auto max-w-3xl px-4 py-12">
        <Card>
          <CardHeader>
            <CardTitle className="text-2xl">Privacy Policy</CardTitle>
            <CardDescription>
              Last updated: December 9, 2026 · Scholarmancy is operated by Noctusoft, Inc.
              (https://noctusoft.com)
            </CardDescription>
          </CardHeader>
          <CardContent className="prose prose-gray dark:prose-invert max-w-none space-y-6">
            <p className="text-sm text-gray-600 dark:text-gray-400">
              Scholarmancy (&ldquo;we&rdquo;, &ldquo;us&rdquo;, or &ldquo;our&rdquo;) is operated by NoctuSoft, Inc.
              This policy explains what information we collect, how we use it, and your rights regarding it.
              It applies to the Scholarmancy iOS and Android apps, the Chrome extension, and the Scholarmancy web platform.
            </p>

            <section>
              <h2 className="text-lg font-semibold">1. Information We Collect</h2>

              <h3 className="text-base font-semibold mt-4">a) Account Information</h3>
              <p className="text-sm text-gray-600 dark:text-gray-400">
                When you create a Scholarmancy account we collect your email address and a hashed password
                to authenticate you. If you opt in to SMS notifications, we also collect your phone number.
                You may also sign in with Apple, Google, or Microsoft. Those providers send us the email
                address and display name you authorize — we do not receive your provider password.
              </p>

              <h3 className="text-base font-semibold mt-4">b) School Portal Credentials</h3>
              <p className="text-sm text-gray-600 dark:text-gray-400">
                Your school portal username and password are stored <strong>exclusively on your device</strong>
                (iOS Keychain / Secure Enclave, Android Keystore, or the browser extension&apos;s local storage).
                They are <strong>never transmitted to Scholarmancy servers</strong> and are never shared with any
                third party. Removing the app or extension, or deleting your account, erases them from that device.
              </p>

              <h3 className="text-base font-semibold mt-4">c) Academic Data</h3>
              <p className="text-sm text-gray-600 dark:text-gray-400">
                When you trigger a sync from the iOS app, Android app, Chrome extension, or local CLI, that client
                reads your academic data (assignments, grades, attendance records, and course information) directly
                from your school&apos;s portal. This data is transmitted to Scholarmancy servers solely to display it
                back to you and to send you notifications. We do not sell, license, or share this data with advertisers
                or third parties.
              </p>

              <h3 className="text-base font-semibold mt-4">d) Device Identifiers and Push Tokens</h3>
              <p className="text-sm text-gray-600 dark:text-gray-400">
                We collect your device&apos;s push notification token to deliver sync-complete and assignment alerts.
                This token is associated with your account and is never used for advertising.
              </p>

              <h3 className="text-base font-semibold mt-4">e) Sign in with Apple, Google, and Microsoft</h3>
              <p className="text-sm text-gray-600 dark:text-gray-400">
                If you choose Sign in with Apple, we receive the Apple-provided email (or a private relay address)
                and your name only if you share it. We use that information solely to create or link your
                Scholarmancy account. You can hide your email via Apple&apos;s Hide My Email. Disconnecting
                Apple, Google, or Microsoft sign-in, or deleting your Scholarmancy account, stops further
                use of that provider identity.
              </p>
            </section>

            <section>
              <h2 className="text-lg font-semibold">2. How We Use Your Information</h2>
              <ul className="text-sm text-gray-600 dark:text-gray-400 list-disc list-inside space-y-1">
                <li>Authenticate you and secure your account</li>
                <li>Display your academic data within the app and web dashboard</li>
                <li>Send push notifications and, if opted in, SMS alerts</li>
                <li>Maintain sync history logs</li>
                <li>Improve reliability and performance of the service</li>
              </ul>
            </section>

            <section>
              <h2 className="text-lg font-semibold">Server-side analysis (optional)</h2>
              <p className="text-sm text-gray-600 dark:text-gray-400">
                If you turn this on in account settings, Scholarmancy may send your child&apos;s synced academic data
                (course files and images, grades, assignments, and agenda items) to our secure AI processing service
                to link files to assignments, extract short descriptions, write short summaries of grades and the
                agenda, and write the short AI paragraph in digest and morning emails. This is{' '}
                <strong>off by default</strong>; we run it only after you enable it. When a child is shared between
                adults, we run it only when both the child&apos;s account owner and the person who will see the result
                have turned it on. Turning it off stops new processing. We do not sell this data for advertising or
                marketing. We do not use it to train public AI models.
              </p>
            </section>

            <section>
              <h2 className="text-lg font-semibold">Text messages</h2>
              <p className="text-sm text-gray-600 dark:text-gray-400">
                If you opt in, Scholarmancy sends text messages about grade and assignment alerts and sign-in
                links to the mobile number you provide. When a parent adds a co-parent or guardian, we do not text
                the number they enter; that person opts in themselves from a link the parent shares, and we record
                their consent with the time, IP address, and browser. Message frequency varies. Message and data rates may
                apply. Reply STOP to opt out or HELP for help. You can also update notification preferences in
                your account settings.
              </p>
              <p className="text-sm text-gray-600 dark:text-gray-400 mt-2">
                We do not share, sell, or provide your mobile phone number or SMS opt-in data to third parties or affiliates for marketing or promotional purposes.
              </p>
            </section>

            <section>
              <h2 className="text-lg font-semibold">4. Data Security</h2>
              <p className="text-sm text-gray-600 dark:text-gray-400">
                All data in transit is encrypted via TLS 1.2+. School portal credentials never leave your device.
                Scholarmancy account passwords are hashed with bcrypt before storage. We do not sell your personal
                information.
              </p>
            </section>

            <section>
              <h2 className="text-lg font-semibold">5. Children&apos;s Privacy</h2>
              <p className="text-sm text-gray-600 dark:text-gray-400">
                Scholarmancy is intended for use by parents and students aged 13 and older. We do not knowingly
                collect personal information from children under 13. If you believe a child under 13 has provided
                us personal information, contact us and we will delete it promptly.
              </p>
            </section>

            <section>
              <h2 className="text-lg font-semibold">6. Data Retention</h2>
              <p className="text-sm text-gray-600 dark:text-gray-400">
                Academic data is retained while your account is active. You may delete your account at any time
                from the app (Settings → Delete account) or via our{' '}
                <Link href="/delete-account" className="font-medium text-blue-600 hover:underline dark:text-blue-400">
                  account deletion page
                </Link>
                . Deletion permanently removes your account, academic data, and linked sign-in providers
                within 30 days.
              </p>
            </section>

            <section>
              <h2 className="text-lg font-semibold">7. Your Rights</h2>
              <p className="text-sm text-gray-600 dark:text-gray-400">
                Depending on your jurisdiction you may have rights to access, correct, or delete your personal data.
                Contact us at{' '}
                <Link href="mailto:privacy@scholarmancy.com" className="font-medium text-blue-600 hover:underline dark:text-blue-400">
                  privacy@scholarmancy.com
                </Link>{' '}
                to exercise these rights.
              </p>
            </section>

            <section>
              <h2 className="text-lg font-semibold">8. Cookies and Tracking</h2>
              <p className="text-sm text-gray-600 dark:text-gray-400">
                We use essential cookies to maintain your session and preferences on the web platform.
                We count page visits on our public pages with Umami, an open-source counter we run on our
                own server. It sets no cookies, is not used on signed-in pages, and does not collect names,
                emails or IP addresses we can tie to you.
              </p>
            </section>

            <section>
              <h2 className="text-lg font-semibold">9. Third-Party Services</h2>
              <p className="text-sm text-gray-600 dark:text-gray-400">
                Scholarmancy uses Expo Application Services (EAS) to build and deliver the iOS and Android apps;
                Apple, Google, and Microsoft for optional social sign-in; Apple Push Notification Service (APNs)
                for iOS push; Firebase Cloud Messaging (FCM) for Android push; SendGrid for email; and Twilio
                for optional SMS. These services have their own privacy policies. We do not sell personal
                information and we do not use this data for advertising.
              </p>
            </section>

            <section>
              <h2 className="text-lg font-semibold">10. Changes to This Policy</h2>
              <p className="text-sm text-gray-600 dark:text-gray-400">
                We may update this policy from time to time. The &ldquo;Last updated&rdquo; date at the top reflects
                the most recent revision. Continued use of the app or service after changes constitutes acceptance.
              </p>
            </section>

            <section>
              <h2 className="text-lg font-semibold">11. Contact Us</h2>
              <p className="text-sm text-gray-600 dark:text-gray-400">
                NoctuSoft, Inc.<br />
                Email:{' '}
                <Link href="mailto:privacy@scholarmancy.com" className="font-medium text-blue-600 hover:underline dark:text-blue-400">
                  privacy@scholarmancy.com
                </Link>
                <br />
                Website:{' '}
                <Link href="https://scholarmancy.com" className="font-medium text-blue-600 hover:underline dark:text-blue-400">
                  https://scholarmancy.com
                </Link>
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
