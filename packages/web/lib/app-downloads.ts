/**
 * Where a parent can get the phone app today.
 *
 * The site must only offer a download that exists. On 25 Nov 2026 `/get-app`
 * and `/magic` linked to App Store and Google Play listings that answered 404,
 * so a parent who was told to "finish connecting in the app" had nowhere to
 * get it.
 *
 * Change an entry on the day that listing is live, and not before:
 *   App Store   https://apps.apple.com/app/scholarmancy/id6798499288
 *   Google Play https://play.google.com/store/apps/details?id=com.scholarmancy.app
 * The page tests name both listings; update them in the same change.
 */

export type PhonePlatform = 'ios' | 'android';

export interface IAppDownload {
  /** Where the button goes. */
  readonly url: string;
  /** Button text. */
  readonly label: string;
  /** One line under the button for what the parent should know first. */
  readonly hint?: string;
}

/**
 * Which site this build is.
 *
 * `tester`: the test site. Its apps talk to the test server, and anyone with the link may
 * join. `production`: the real site. Until the apps are in the stores it offers no public
 * download, because a public test build would not see a real family's account.
 *
 * Set at build time with NEXT_PUBLIC_APP_LANE=tester; anything else is production.
 */
export type AppLane = 'production' | 'tester';

export function appLane(value: string | undefined = process.env['NEXT_PUBLIC_APP_LANE']): AppLane {
  return value === 'tester' ? 'tester' : 'production';
}

type AppDownloads = Readonly<Record<PhonePlatform, IAppDownload | null>>;

/**
 * The Play internal test's join page (Play Console → Testing → Internal testing → Testers →
 * "Join on the web"). It installs the build that talks to the real server, and only for Google
 * accounts on the internal testers list.
 *
 * The real site must never link the shared page `play.google.com/apps/testing/<package>`.
 * Closed and open testing share that page, open testing carries the test-server build, and Play
 * gives a tester the highest build of every test they have joined. A family that joined there
 * would get an app that cannot see their children.
 */
export const PLAY_INTERNAL_TEST_URL =
  'https://play.google.com/apps/internaltest/4701157969789325074';

/** `null` means there is no way to get the app on that platform today. */
const DOWNLOADS_BY_LANE: Readonly<Record<AppLane, AppDownloads>> = {
  production: {
    // No public iPhone download until the App Store listing is live: the TestFlight public
    // link belongs to the test site.
    ios: null,
    android: {
      // Play internal testing. Google lets a phone join only when its Google account is on
      // the testers list the account owner keeps.
      url: PLAY_INTERNAL_TEST_URL,
      label: 'Get the Android app (beta)',
      hint: 'The Android app is in a closed beta on Google Play. The link works once the Google account on your phone has been added as a tester. Ask the family member who set up Scholarmancy.',
    },
  },
  tester: {
    // TestFlight public link for the PilotTesting group.
    ios: {
      url: 'https://testflight.apple.com/join/YMAKAqh8',
      label: 'Get the iPhone app (test version)',
      hint: 'This is the test version of the iPhone and iPad app, for use with this test site. The link opens TestFlight, Apple’s app for test versions.',
    },
    // No public Android test yet. On the day Google approves the open test (the test-server
    // build), add `https://play.google.com/apps/testing/com.scholarmancy.app` here, and not before.
    android: null,
  },
};

/** Where a parent can get the phone app from this site today. */
export function appDownloads(lane: AppLane = appLane()): AppDownloads {
  return DOWNLOADS_BY_LANE[lane];
}

/** What to say where a platform has no download. */
export const NO_APP_NOTE: Readonly<Record<PhonePlatform, string>> = {
  ios: 'The iPhone app is not in the App Store yet.',
  android: 'The Android app is not in Google Play yet.',
};

/** How to name the devices a platform's app runs on, mid-sentence. */
export const PLATFORM_DEVICES: Readonly<Record<PhonePlatform, string>> = {
  ios: 'an iPhone or iPad',
  android: 'an Android phone',
};

export function otherPlatform(platform: PhonePlatform): PhonePlatform {
  return platform === 'ios' ? 'android' : 'ios';
}

/** Which phone app, if any, this browser could open. `null` on a computer. */
export function detectPhonePlatform(userAgent: string): PhonePlatform | null {
  if (/iphone|ipad|ipod/i.test(userAgent)) {
    return 'ios';
  }
  if (/android|mobile/i.test(userAgent)) {
    return 'android';
  }
  return null;
}
