import { readFileSync } from 'fs';
import { join } from 'path';
import { STORE_LEGAL_URLS, planWebLinks } from './legalUrls';

describe('store compliance wiring (mobile)', () => {
  it('exposes web pricing and delete-account URLs without price text', () => {
    expect(planWebLinks('https://api.scholarmancy.com').pricing).toBe(
      'https://scholarmancy.com/pricing'
    );
    expect(STORE_LEGAL_URLS.deleteAccount).toBe('https://scholarmancy.com/delete-account');
    expect(planWebLinks('https://api.scholarmancy.com').pricing).not.toMatch(/\d/);
  });

  it('SettingsScreen exposes server AI consent toggle for parents', () => {
    const src = readFileSync(join(__dirname, '../screens/SettingsScreen.tsx'), 'utf8');
    expect(src).toMatch(/testID="switch-server-ai"/);
    expect(src).toMatch(/updateServerAiConsent/);
  });

  it('SettingsScreen deletes the account in the app (5.1.1(v)) with a stable test id', () => {
    const src = readFileSync(join(__dirname, '../screens/SettingsScreen.tsx'), 'utf8');
    expect(src).toContain('testID="link-delete-account"');
    expect(src).toContain('<DeleteAccountSheet');
    // No longer hands the user off to a web page to delete.
    expect(src).not.toContain('STORE_LEGAL_URLS.deleteAccount');
  });

  it('OnboardingScreen shows the See plans link only where the store allows it', () => {
    const src = readFileSync(join(__dirname, '../onboarding/OnboardingScreen.tsx'), 'utf8');
    // The link, its label and its test id come from seePlansLink, for the website that goes
    // with the API this build talks to.
    expect(src).toContain('seePlansLink(planWebLinks(apiClient.baseUrlValue))');
    expect(src).toContain('testID={plansLink.testID}');
    expect(src).toContain('{plansLink.label}');
    // iOS on a US-locale device only; never on Android (Google Play).
    expect(src).toContain('canLinkToWebPlans(Platform.OS, resolvedDeviceLocale())');
    // The link sits directly inside the gate (the gap is the opening tag and its style prop).
    expect(src).toMatch(/\{canLinkOut && \(\s*<TouchableOpacity[\s\S]{0,120}?plansLink\.url/);
    // The screen opens no other address and holds none of its own.
    expect(src.match(/Linking\.openURL/g)).toHaveLength(1);
    expect(src).not.toMatch(/https?:\/\/[a-z-]*\.?scholarmancy\.com/);
    expect(src).not.toContain('isUsStorefrontLocale');
  });

  it('OnboardingScreen words the student limit itself and names no fixed number', () => {
    const src = readFileSync(join(__dirname, '../onboarding/OnboardingScreen.tsx'), 'utf8');
    expect(src).toContain('onboardingLimitNotice(applyResult)');
    expect(src).toContain('setLocalError(onboardingErrorText(err))');
    expect(src).toContain('getSubscription: () => apiClient.getSubscription()');
    expect(src).not.toMatch(/supports one student/i);
    expect(src).not.toMatch(/upgrade|\bbuy\b|purchase|\bprice|\$\d/i);
  });

  it('no screen opens the pricing or billing page outside the gated links', () => {
    const screens = ['../screens/PlanScreen.tsx', '../onboarding/OnboardingScreen.tsx'];
    for (const file of screens) {
      const src = readFileSync(join(__dirname, file), 'utf8');
      expect(src).toContain('canLinkToWebPlans');
    }
    const settings = readFileSync(join(__dirname, '../screens/SettingsScreen.tsx'), 'utf8');
    expect(settings).not.toMatch(/STORE_LEGAL_URLS\.(pricing|billing)/);
    expect(settings).not.toMatch(/planWebLinks|seePlansLink|planManageLinks/);
  });

  it('the sync screens and sync history show the phone’s wording for the student limit', () => {
    for (const file of ['../screens/SyncScreen.tsx', '../screens/SyncAllScreen.tsx']) {
      const src = readFileSync(join(__dirname, file), 'utf8');
      expect(src).toContain('isStudentLimit: isStudentLimitError(err)');
    }
    const history = readFileSync(join(__dirname, '../screens/RunHistoryScreen.tsx'), 'utf8');
    expect(history).toContain('withPhoneLimitWording(item.errorMessage)');
    expect(history).toContain('withPhoneLimitWording(run.errorMessage)');
    expect(history).not.toMatch(/\{(item|run)\.errorMessage\}/);
  });
});
