import type { Metadata } from 'next';
import Link from 'next/link';
import {
  GUIDE_DESCRIPTION,
  GUIDE_PATH,
  GUIDE_TITLE,
  guideArticleJsonLd,
  jsonLdScript,
} from '@/lib/seo';

export const metadata: Metadata = {
  title: { absolute: GUIDE_TITLE },
  description: GUIDE_DESCRIPTION,
  alternates: { canonical: GUIDE_PATH },
  openGraph: {
    type: 'article',
    siteName: 'Scholarmancy',
    title: GUIDE_TITLE,
    description: GUIDE_DESCRIPTION,
    url: GUIDE_PATH,
  },
};

const h2 = 'mt-10 text-xl font-semibold text-gray-900 dark:text-gray-100';
const p = 'mt-3 text-base leading-7 text-gray-700 dark:text-gray-300';
const list = 'mt-3 list-disc space-y-2 pl-6 text-base leading-7 text-gray-700 dark:text-gray-300';
const link = 'font-medium text-blue-600 hover:underline dark:text-blue-400';

export default function TrackGradesGuidePage(): React.ReactElement {
  return (
    <div className="min-h-screen bg-white dark:bg-gray-950">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLdScript(guideArticleJsonLd()) }}
      />
      <article className="mx-auto max-w-2xl px-4 py-12" data-testid="guide-track-grades">
        <p className="text-sm text-gray-500">
          <Link href="/" className={link}>
            Scholarmancy
          </Link>{' '}
          · Guide for parents
        </p>
        <h1 className="mt-4 text-3xl font-bold tracking-tight text-gray-900 dark:text-gray-50">
          How to keep track of your child&rsquo;s grades in Canvas, Aeries and Skyward
        </h1>
        <p className={p}>
          Many families deal with more than one school website. The district&rsquo;s student
          information system, often Aeries or Skyward, holds report-card grades and attendance.
          Canvas is where many teachers post assignments, due dates and feedback. Each has its own
          login and its own app, and with more than one child the number of places to check adds up
          fast. This guide covers what each one shows, a ten-minute weekly routine, and the signs
          that mean it is time to step in.
        </p>

        <h2 className={h2}>What each portal shows</h2>
        <ul className={list}>
          <li>
            <strong>Canvas</strong> is a learning management system. Teachers post assignments, due
            dates, submissions and comments there, and some show a running course grade. A parent
            follows a student as an &ldquo;observer&rdquo;, usually in the Canvas Parent app, after
            pairing with a code from the student&rsquo;s account.
          </li>
          <li>
            <strong>Aeries</strong> is a student information system used by many school districts.
            Its parent portal usually shows gradebook scores, class grades and attendance.
          </li>
          <li>
            <strong>Skyward</strong> is a student information system too. Parents use Skyward
            Family Access to see grades, attendance and schedules.
          </li>
        </ul>
        <p className={p}>
          What you can see in each one depends on what your district and each teacher turn on. The
          same assignment can show up in one place before the other, so Canvas and the district
          gradebook do not always match on a given day.
        </p>

        <h2 className={h2}>If Canvas Parent pairing does not work</h2>
        <ul className={list}>
          <li>
            Pairing codes expire and work once. If one fails, have your child make a new one in
            their Canvas account settings and use it right away.
          </li>
          <li>
            Check that you picked your child&rsquo;s own school or district when you signed in.
            Each school system runs its own Canvas.
          </li>
          <li>
            If pairing works but no classes show up, the school may limit what observers can see,
            or the classes may not have started yet. Ask the school&rsquo;s front office who looks
            after Canvas.
          </li>
        </ul>

        <h2 className={h2}>A ten-minute weekly routine</h2>
        <ol className="mt-3 list-decimal space-y-2 pl-6 text-base leading-7 text-gray-700 dark:text-gray-300">
          <li>Pick one day and time, and check every portal then.</li>
          <li>
            Look at missing and late work first. A zero pulls an average down faster than a low
            score.
          </li>
          <li>Then look for any class grade that dropped since last week.</li>
          <li>Then look at what is due in the next seven days, especially projects and tests.</li>
          <li>
            Talk with your child before you email a teacher. They often know about a missing score,
            a late entry or a test that has not been graded yet.
          </li>
        </ol>
        <p className={p}>
          Keep a short note of what you saw each week, so a slow slide shows up as a pattern
          instead of a surprise at report-card time.
        </p>

        <h2 className={h2}>When to step in</h2>
        <ul className={list}>
          <li>The same class has missing work two weeks in a row.</li>
          <li>A class grade drops by a letter or more over a couple of weeks.</li>
          <li>
            Several classes slip at once. That often points to something outside the schoolwork,
            like sleep or a change in schedule.
          </li>
          <li>Your child is surprised by what the portal shows.</li>
        </ul>
        <p className={p}>
          A short, specific email to the teacher works well: name the assignment, ask what is
          needed to make it up, and ask how your child can do better next time.
        </p>

        <h2 className={h2}>More than one child</h2>
        <p className={p}>
          Each child can mean a different set of portals, sometimes in different districts. Keep
          one list of every portal, sign-in page and child, check them all in the same sitting, and
          go through them in the same order each time.
        </p>

        <h2 className={h2}>Where Scholarmancy fits</h2>
        <p className={p}>
          Scholarmancy puts a student&rsquo;s grades, assignments and due dates from Canvas, Aeries
          and Skyward in one dashboard, and emails you when something needs your attention. You
          connect a school from the Scholarmancy phone app: you sign in to the portal on your phone,
          the password stays on the phone, and Scholarmancy&rsquo;s servers never sign in to your
          school.
        </p>
        <p className={p}>
          Today that phone has to be an Android phone. The Android app is in a closed beta on
          Google Play, so your Google account has to be added as a tester first, and the iPhone app
          is not in the App Store yet. The website shows the dashboard and sends the alerts, but it
          cannot connect a school by itself. An account is free for one student.
        </p>
        <p className="mt-6 flex flex-wrap gap-4">
          <Link
            href="/register"
            data-umami-event="signup-click"
            className="rounded-md bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
          >
            Create a free account
          </Link>
          <Link href="/get-app" className={`${link} px-1 py-2 text-sm`}>
            About the Android beta
          </Link>
        </p>
      </article>
    </div>
  );
}
