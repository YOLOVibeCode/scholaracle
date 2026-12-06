import { AlertType } from '@scholaracle/contracts';
import { maskedContact, messageKindOf, studentIdsOf } from './messageRecord';

describe('what a message is in its recipient’s history', () => {
  it.each([
    [{ triggerType: AlertType.GRADE_DROP }, 'alert'],
    [{ triggerType: AlertType.STUDENT_NEEDS_HELP }, 'alert'],
    [{ triggerType: AlertType.MISSING_ASSIGNMENT, triggerData: { missingCount: 1 } }, 'alert'],
    [
      { triggerType: AlertType.MISSING_ASSIGNMENT, triggerData: { missingCount: 2 } },
      'missing_summary',
    ],
    [{ triggerType: 'assignment_reminder' }, 'reminder'],
    [{ triggerType: 'assignment_reminder', messageKind: 'nudge' }, 'nudge'],
    [{ triggerType: 'agenda_remind' }, 'reminder'],
    [{ triggerType: 'weekly_review' }, 'weekly_review'],
    [{ triggerType: 'something_new' }, 'other'],
    // A kind that is not one is not trusted.
    [{ triggerType: AlertType.DEADLINE, messageKind: 'made_up' }, 'alert'],
  ])('%j is %s', (message, kind) => {
    expect(messageKindOf(message)).toBe(kind);
  });
});

describe('studentIdsOf', () => {
  it('keeps student ids once each and drops placeholders', () => {
    const id = '5f00000000000000000000c1';
    expect(studentIdsOf(id, '', 'reminder', undefined, [id, 'stu-1'])).toEqual([id]);
  });
});

describe('maskedContact', () => {
  it('never returns the address itself', () => {
    expect(maskedContact('pip.parent@example.com')).toBe('p***@example.com');
    expect(maskedContact('+15125550100')).toBe('+1***0100');
  });
});
