import type { IOwnerAlertPrefs } from '@scholaracle/database';
import {
  ownerAlertPrefsAfterPatch,
  parseAlertTypesPatch,
  withAlertTypes,
} from './contactAlertTypes';

describe('contact alertTypes patch', () => {
  it('reads absent as unchanged, null as clear, arrays as set', () => {
    expect(parseAlertTypesPatch(undefined)).toBeUndefined();
    expect(parseAlertTypesPatch('grade_drop')).toBeUndefined();
    expect(parseAlertTypesPatch(null)).toBeNull();
    expect(parseAlertTypesPatch(['grade_drop', 7, '', 'deadline'])).toEqual([
      'grade_drop',
      'deadline',
    ]);
    expect(parseAlertTypesPatch([])).toEqual([]);
  });

  it('applies the patch without ever writing a null key', () => {
    const row = { email: 'a@b.c', alertTypes: ['grade_drop'] as readonly string[] };
    expect(withAlertTypes(row, undefined)).toBe(row);
    expect(withAlertTypes(row, ['deadline'])).toEqual({ email: 'a@b.c', alertTypes: ['deadline'] });
    const cleared = withAlertTypes(row, null);
    expect(cleared).toEqual({ email: 'a@b.c' });
    expect('alertTypes' in cleared).toBe(false);
  });
});

describe("the owner's prefs after a save (a patch)", () => {
  const STORED: IOwnerAlertPrefs = {
    receiveAlerts: true,
    alertChannels: ['email', 'push'],
    alertTypes: ['grade_drop'],
    weeklyReviewCopy: true,
    delivery: 'digest',
  };

  it('keeps every field the save leaves out', () => {
    expect(ownerAlertPrefsAfterPatch(STORED, {}, false)).toEqual(STORED);
    expect(
      ownerAlertPrefsAfterPatch(STORED, { receiveAlerts: false, alertChannels: [] }, false)
    ).toEqual({ ...STORED, receiveAlerts: false, alertChannels: [] });
  });

  it('null clears alertTypes and delivery without writing a null key', () => {
    const cleared = ownerAlertPrefsAfterPatch(STORED, { alertTypes: null, delivery: null }, false);
    expect(cleared).toEqual({
      receiveAlerts: true,
      alertChannels: ['email', 'push'],
      weeklyReviewCopy: true,
    });
    expect('alertTypes' in cleared).toBe(false);
    expect('delivery' in cleared).toBe(false);
  });

  it('starts a first save from the defaults delivery reads', () => {
    expect(ownerAlertPrefsAfterPatch(undefined, { delivery: 'now' }, false)).toEqual({
      receiveAlerts: true,
      alertChannels: ['email'],
      weeklyReviewCopy: false,
      delivery: 'now',
    });
  });

  it('stores textsOff only when the save decided it', () => {
    expect(ownerAlertPrefsAfterPatch(STORED, {}, true)).toEqual({ ...STORED, textsOff: true });
    expect(ownerAlertPrefsAfterPatch({ ...STORED, textsOff: true }, {}, false)).toEqual(STORED);
  });
});
