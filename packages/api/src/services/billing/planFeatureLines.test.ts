import { planFeatureLines, planFeaturesForApi } from './planFeatureLines';

describe('planFeatureLines', () => {
  it('describes free plan limits', () => {
    expect(planFeaturesForApi('free').maxStudents).toBe(1);
    expect(planFeatureLines('free')).toEqual(expect.arrayContaining(['1 student', 'Email alerts']));
  });

  it('describes the premium plan by its students and its alerts', () => {
    const lines = planFeatureLines('premium');
    expect(planFeaturesForApi('premium').maxStudents).toBe(2);
    expect(lines).toEqual(expect.arrayContaining(['2 students', 'Email and text alerts']));
  });

  it('gives text alerts to paid plans only', () => {
    expect(planFeatureLines('free')).not.toContain('Email and text alerts');
    for (const plan of ['starter', 'premium', 'family', 'enterprise'] as const) {
      expect(planFeatureLines(plan)).toContain('Email and text alerts');
    }
  });

  it('names nothing the product does not do yet', () => {
    const lines = (['free', 'starter', 'premium', 'family', 'enterprise'] as const).flatMap(
      (plan) => planFeatureLines(plan)
    );
    expect(lines.join(' | ')).not.toMatch(/history|analytics|priority support|integration/i);
  });
});
