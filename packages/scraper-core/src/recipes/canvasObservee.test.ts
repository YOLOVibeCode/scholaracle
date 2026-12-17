import { canvasSubmissionFromAssignment, pickCanvasObserveeId } from './canvasObservee';

const ANN = { id: '42', name: 'Ann Example' };
const BEN = { id: '99', name: 'Ben Example' };

describe('pickCanvasObserveeId', () => {
  it('uses an explicit Canvas user id when it is in the list', () => {
    expect(pickCanvasObserveeId([ANN, BEN], { observeeUserId: '99' })).toBe('99');
  });

  it('ignores an explicit id that is not an observee', () => {
    expect(pickCanvasObserveeId([ANN], { observeeUserId: 'stu-emma' })).toBe('42');
  });

  it('matches the child name when two observees share one parent account', () => {
    expect(pickCanvasObserveeId([ANN, BEN], { studentNameHint: 'Ann Example' })).toBe('42');
    expect(pickCanvasObserveeId([ANN, BEN], { studentNameHint: 'ben' })).toBe('99');
  });

  it('does not mix siblings when the name does not match', () => {
    expect(pickCanvasObserveeId([ANN, BEN], { studentNameHint: 'Casey Other' })).toBeUndefined();
  });

  it('does not pick a sibling whose name only contains the hint', () => {
    const hannah = { id: '7', name: 'Hannah Example' };
    expect(pickCanvasObserveeId([hannah, BEN], { studentNameHint: 'Ann' })).toBeUndefined();
  });

  it('cannot tell two siblings apart by family name alone', () => {
    expect(pickCanvasObserveeId([ANN, BEN], { studentNameHint: 'Example' })).toBeUndefined();
  });

  it('matches the name however the portal orders or punctuates it', () => {
    const listed = { id: '42', name: 'Example, Ann M.' };
    expect(pickCanvasObserveeId([listed, BEN], { studentNameHint: 'Ann Example' })).toBe('42');
  });

  it('cannot tell with several observees and no hint', () => {
    expect(pickCanvasObserveeId([ANN, BEN])).toBeUndefined();
  });

  it('uses the only observee when there is no hint', () => {
    expect(pickCanvasObserveeId([ANN])).toBe('42');
  });
});

describe('canvasSubmissionFromAssignment', () => {
  it('returns the student object Canvas sends for a student account', () => {
    expect(
      canvasSubmissionFromAssignment({
        submission: { workflow_state: 'graded', missing: false },
      })
    ).toEqual({ workflow_state: 'graded', missing: false });
  });

  it('picks the named child from an observed_users array', () => {
    const assignment = {
      submission: [
        { user_id: 42, workflow_state: 'submitted', missing: false },
        { user_id: 99, workflow_state: 'unsubmitted', missing: true },
      ],
    };
    expect(canvasSubmissionFromAssignment(assignment, '99')).toEqual({
      user_id: 99,
      workflow_state: 'unsubmitted',
      missing: true,
    });
    expect(canvasSubmissionFromAssignment(assignment, '7')).toBeUndefined();
    expect(canvasSubmissionFromAssignment(assignment)).toBeUndefined();
  });
});
