import { gradeBarColor, gradeColorClass, gradeHexColor, gradeTextColor } from './grade-colors';

describe('grade colors', () => {
  it('uses muted colors when the course has no numeric percent', () => {
    expect(gradeTextColor(undefined)).toBe('text-muted-foreground');
    expect(gradeTextColor(null)).toBe('text-muted-foreground');
    expect(gradeBarColor(undefined)).toBe('bg-muted-foreground/30');
    expect(gradeColorClass(undefined)).toBe('text-muted-foreground');
    expect(gradeHexColor(undefined)).toBe('#94a3b8');
  });

  it('does not treat a missing number as a failing (red) grade', () => {
    expect(gradeTextColor(undefined)).not.toMatch(/red/);
    expect(gradeBarColor(Number.NaN)).not.toMatch(/red/);
    expect(gradeColorClass(null, 'none')).not.toMatch(/red/);
  });

  it('still colors a finite percent by band', () => {
    expect(gradeTextColor(92)).toMatch(/emerald/);
    expect(gradeTextColor(72)).toMatch(/amber/);
    expect(gradeTextColor(62)).toMatch(/orange/);
    expect(gradeTextColor(50)).toMatch(/red/);
  });
});
