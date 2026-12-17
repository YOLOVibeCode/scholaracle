import { PLAN_FEATURES, type SubscriptionPlan } from '@scholaracle/database';

export interface IPlanFeaturesPayload {
  readonly maxStudents: number;
  readonly emailNotifications: boolean;
  readonly smsNotifications: boolean;
  readonly prioritySupport: boolean;
  readonly advancedAnalytics: boolean;
}

function studentLine(maxStudents: number): string {
  if (maxStudents < 0) {
    return 'Unlimited students';
  }
  if (maxStudents === 1) {
    return '1 student';
  }
  return `${maxStudents} students`;
}

/** The same on every plan. Kept in step with the pricing page (web `planCatalog.ts`). */
const ON_EVERY_PLAN: readonly string[] = ['Canvas, Aeries and Skyward', 'Sharing with co-parents'];

export function planFeaturesForApi(plan: SubscriptionPlan): IPlanFeaturesPayload {
  return PLAN_FEATURES[plan];
}

/**
 * The bullets a plan shows on the billing page and in the phone app. They name only what
 * the product does today: how many students the plan covers and which alerts it sends.
 */
export function planFeatureLines(plan: SubscriptionPlan): readonly string[] {
  const f = PLAN_FEATURES[plan];
  const alerts = f.smsNotifications ? 'Email and text alerts' : 'Email alerts';
  return [studentLine(f.maxStudents), alerts, ...ON_EVERY_PLAN];
}
