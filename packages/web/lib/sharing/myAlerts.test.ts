import {
  ALERT_TYPE_KEYS,
  contactPatch,
  deliveryOptions,
  draftFromPerson,
  needsChannel,
  ownerPrefsRequest,
  silenced,
  toggleType,
  turnAlerts,
  typeChecked,
} from './myAlerts';

describe('my alerts for one child', () => {
  it('reads a row the server never narrowed as every type, my account deciding', () => {
    const draft = draftFromPerson({ alertChannels: ['email', 'push'] });

    expect(draft).toEqual({
      receiveAlerts: true,
      channels: ['email', 'push'],
      types: null,
      weeklyReviewCopy: false,
      delivery: 'account',
    });
    expect(ALERT_TYPE_KEYS.every((type) => typeChecked(draft, type))).toBe(true);
  });

  it('offers every alert type the API knows, asking for help included', () => {
    expect(ALERT_TYPE_KEYS).toContain('student_needs_help');
  });

  it('keeps a stored choice of now or digest', () => {
    expect(draftFromPerson({ delivery: 'digest' }).delivery).toBe('digest');
    expect(draftFromPerson({ delivery: 'now' }).delivery).toBe('now');
  });

  it('turning one type off narrows the list; turning it back on is every type again', () => {
    const all = draftFromPerson({});
    const narrowed = toggleType(all, 'positive');

    expect(narrowed.types).toEqual(ALERT_TYPE_KEYS.filter((t) => t !== 'positive'));
    expect(typeChecked(narrowed, 'positive')).toBe(false);
    expect(toggleType(narrowed, 'positive').types).toBeNull();
  });

  it('turning alerts back on with no channel left brings email and push back', () => {
    const silent = silenced(draftFromPerson({ alertChannels: ['sms'] }));

    expect(silent).toEqual(expect.objectContaining({ receiveAlerts: false, channels: [] }));
    expect(turnAlerts(silent, true).channels).toEqual(['email', 'push']);
    expect(turnAlerts(draftFromPerson({ alertChannels: ['sms'] }), true).channels).toEqual(['sms']);
  });

  it('alerts on with no channel needs one; alerts off does not', () => {
    const none = { ...draftFromPerson({}), channels: [] };

    expect(needsChannel(none)).toBe(true);
    expect(needsChannel({ ...none, receiveAlerts: false })).toBe(false);
  });

  it('sends "every type" and "my account decides" as null, so both can be undone', () => {
    const draft = draftFromPerson({ alertTypes: ['grade_drop'], delivery: 'digest' });
    const back = { ...toggleType(draft, 'grade_drop'), delivery: 'account' as const };

    expect(contactPatch(draft)).toEqual({
      receiveAlerts: true,
      alertChannels: ['email'],
      alertTypes: ['grade_drop'],
      weeklyReviewCopy: false,
      delivery: 'digest',
    });
    expect(contactPatch({ ...back, types: null })).toEqual(
      expect.objectContaining({ alertTypes: null, delivery: null })
    );
  });

  it('the owner route replaces everything, so every field is in its body', () => {
    const draft = { ...draftFromPerson({ weeklyReviewCopy: true }), delivery: 'now' as const };

    expect(ownerPrefsRequest(draft)).toEqual({
      receiveAlerts: true,
      alertChannels: ['email'],
      alertTypes: null,
      weeklyReviewCopy: true,
      delivery: 'now',
    });
  });

  it('says in one sentence what each way of hearing does, naming the child', () => {
    const options = deliveryOptions('Maya');

    expect(options.map((o) => [o.value, o.label])).toEqual([
      ['now', 'As it happens'],
      ['digest', 'In my digest'],
      ['account', 'Use my account settings'],
    ]);
    expect(options[1]?.hint).toBe(
      'Email waits for your digest, texts for your daily text summary, and no push. A request for help from Maya still comes right away.'
    );
  });
});
