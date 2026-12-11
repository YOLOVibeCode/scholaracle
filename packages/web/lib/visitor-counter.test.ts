import {
  COUNTED_PATHS,
  COUNTER_DOMAINS,
  COUNTER_SCRIPT_SRC,
  COUNTER_WEBSITE_ID,
  counterBeforeSend,
  isCountedPath,
} from './visitor-counter';
import { GUIDE_PATH } from './seo';

describe('visitor counter settings', () => {
  it('points at the Noctusoft counter and counts only scholarmancy.com', () => {
    expect(COUNTER_SCRIPT_SRC).toBe('https://pulse.noctusoft.com/p');
    expect(COUNTER_WEBSITE_ID).toBe('dd95434f-58c9-430d-88aa-eb9d23c2b5fd');
    expect(COUNTER_DOMAINS).toBe('scholarmancy.com');
  });

  it('counts the public pages', () => {
    for (const p of ['/', '/pricing', GUIDE_PATH, '/get-app', '/register', '/privacy', '/terms', '/support', '/sms', '/delete-account']) {
      expect(isCountedPath(p)).toBe(true);
    }
    expect(isCountedPath('/pricing/')).toBe(true);
    expect(isCountedPath('/pricing?utm_source=google')).toBe(true);
    expect(COUNTED_PATHS).toContain('/get-app');
  });

  it('never counts signed-in parent, student or admin pages', () => {
    for (const p of ['/dashboard', '/dashboard/students/abc', '/alerts', '/admin', '/studio', '/connector', '/login', '/s/abc', '/magic/xyz', '/reset-password']) {
      expect(isCountedPath(p)).toBe(false);
    }
    expect(isCountedPath(null)).toBe(false);
    expect(isCountedPath('')).toBe(false);
  });
});

describe('counterBeforeSend', () => {
  it('passes page views and events from counted pages', () => {
    const payload = { url: '/pricing?utm_campaign=scholarmancy-parents' };
    expect(counterBeforeSend('event', payload)).toBe(payload);
    const full = { url: 'https://scholarmancy.com/' };
    expect(counterBeforeSend('event', full)).toBe(full);
  });

  it('drops anything sent from a signed-in page, even after in-app navigation from home', () => {
    expect(counterBeforeSend('event', { url: '/dashboard' })).toBe(false);
    expect(counterBeforeSend('event', { url: 'https://scholarmancy.com/dashboard/students/abc' })).toBe(false);
    expect(counterBeforeSend('event', {})).toBe(false);
  });
});
