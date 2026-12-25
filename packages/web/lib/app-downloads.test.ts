import {
  NO_APP_NOTE,
  PLAY_STORE_URL,
  appDownloads,
  appLane,
  detectPhonePlatform,
} from './app-downloads';

describe('detectPhonePlatform', () => {
  it('recognises an iPhone and an iPad', () => {
    expect(
      detectPhonePlatform(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148'
      )
    ).toBe('ios');
    expect(
      detectPhonePlatform('Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15')
    ).toBe('ios');
  });

  it('recognises an Android phone', () => {
    expect(
      detectPhonePlatform(
        'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36'
      )
    ).toBe('android');
  });

  it('returns null for a computer', () => {
    expect(
      detectPhonePlatform(
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15'
      )
    ).toBeNull();
  });
});

describe('appLane', () => {
  it('is the test site only for the exact value "tester"', () => {
    expect(appLane('tester')).toBe('tester');
    for (const value of [undefined, '', 'production', 'Tester', 'true']) {
      expect(appLane(value)).toBe('production');
    }
  });
});

describe('appDownloads', () => {
  const lanes = ['production', 'tester'] as const;

  it('keeps the TestFlight public link off the real site', () => {
    expect(appDownloads('production').ios).toBeNull();
    expect(appDownloads('tester').ios?.url).toBe('https://testflight.apple.com/join/YMAKAqh8');
    expect(appDownloads('tester').ios?.label).toMatch(/test version/);
  });

  it('links the real site to the public Google Play listing, which anyone can install', () => {
    expect(appDownloads('production').android?.url).toBe(PLAY_STORE_URL);
    expect(PLAY_STORE_URL).toBe(
      'https://play.google.com/store/apps/details?id=com.scholarmancy.app'
    );
    // No tester list and nobody to ask: a stranger can install it.
    expect(appDownloads('production').android?.hint).not.toMatch(/tester|beta|ask/i);
    expect(appDownloads('production').android?.label).not.toMatch(/beta/i);
  });

  it('never links the real site to a Play test a stranger cannot join', () => {
    for (const download of Object.values(appDownloads('production'))) {
      expect(download?.url ?? '').not.toContain('/apps/internaltest/');
    }
  });

  it('never links the real site to the testing page it shares with the test-server build', () => {
    for (const download of Object.values(appDownloads('production'))) {
      expect(download?.url ?? '').not.toContain('/apps/testing/');
    }
  });

  it('offers no Android test download before the Play test link works', () => {
    expect(appDownloads('tester').android).toBeNull();
  });

  it('offers only https links', () => {
    for (const lane of lanes) {
      for (const download of Object.values(appDownloads(lane))) {
        if (download) {
          expect(download.url).toMatch(/^https:\/\//);
          expect(download.label.length).toBeGreaterThan(0);
        }
      }
    }
  });

  it('has a plain sentence for every platform that has no download', () => {
    for (const lane of lanes) {
      for (const platform of ['ios', 'android'] as const) {
        if (appDownloads(lane)[platform] === null) {
          expect(NO_APP_NOTE[platform].length).toBeGreaterThan(0);
        }
      }
    }
  });
});
