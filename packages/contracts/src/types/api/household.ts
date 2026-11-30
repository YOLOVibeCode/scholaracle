/**
 * Portal accounts and per-student source bindings (household ingest mapping).
 * Server never stores portal credentials — only metadata and binding rows.
 * GET /api/household/sources is the household-wide view of those rows.
 */

import type { ISourceIngestLastCounts } from '../../models/Ingest';
import type { StudentAccess } from './sharing';

export interface ISlcPortalAccount {
  readonly portalAccountId: string;
  readonly provider: string;
  readonly adapterId: string;
  readonly portalBaseUrl: string;
  readonly institutionExternalId: string;
  readonly displayName: string;
  readonly createdAt?: string;
  readonly updatedAt?: string;
}

export interface ISlcBinding {
  readonly portalAccountId: string;
  readonly studentId: string;
  readonly sourceId: string;
  readonly studentExternalId: string;
  readonly createdAt?: string;
  readonly updatedAt?: string;
}

/** PUT /api/portal-accounts — upsert by provider + portalBaseUrl. */
export interface IPortalAccountUpsertRequest {
  readonly provider: string;
  readonly adapterId: string;
  readonly portalBaseUrl: string;
  readonly institutionExternalId: string;
  readonly displayName: string;
}

export interface IPortalAccountUpsertResponse {
  readonly portalAccount: ISlcPortalAccount;
}

/** PUT /api/portal-accounts/:portalAccountId/bindings */
export interface IPortalBindingUpsertRequest {
  readonly studentId: string;
  readonly sourceId: string;
  readonly studentExternalId: string;
}

export interface IPortalBindingUpsertResponse {
  readonly binding: ISlcBinding;
}

/** POST /api/ingest/v1/runs/:runId/envelope — missing binding. */
export const INGEST_MISSING_BINDING_CODE = 'MISSING_BINDING' as const;

export interface IIngestMissingBindingResponse {
  readonly success: false;
  readonly error: string;
  readonly code: typeof INGEST_MISSING_BINDING_CODE;
}

/** Gradebook (SIS/LMS) vs school messages (ParentSquare and similar). */
export type HouseholdSourceKind = 'gradebook' | 'school_messages';

export interface IHouseholdSourceViewer {
  readonly userId: string;
  readonly name: string;
  readonly access: StudentAccess;
}

export type HouseholdChildSourceStatus = 'active' | 'error' | 'disabled' | 'never_synced';

/** Prefix mobile sign-in failures use in data source lastError (see mobile signInFailureCodes). */
const PORTAL_SIGN_IN_FAILURE_PREFIX = /^(LOGIN_FAILED|MFA_REQUIRED|SSO_UNSUPPORTED):/;

export function householdSourceNeedsSignIn(params: {
  readonly status: HouseholdChildSourceStatus;
  readonly lastError?: string | null;
}): boolean {
  if (params.status === 'active') return false;
  const err = params.lastError?.trim();
  if (!err) return false;
  return PORTAL_SIGN_IN_FAILURE_PREFIX.test(err);
}

export interface IHouseholdChildSource {
  readonly sourceId: string;
  readonly provider: string;
  readonly displayName: string;
  readonly kind: HouseholdSourceKind;
  readonly status: HouseholdChildSourceStatus;
  readonly needsSignIn: boolean;
  readonly lastSuccessAt?: string;
  readonly lastSyncedByUserId?: string;
  readonly lastSyncedByName?: string;
  readonly lastCounts?: ISourceIngestLastCounts;
  readonly dataTypes: readonly string[];
}

export interface IHouseholdChildSources {
  readonly studentId: string;
  readonly name: string;
  readonly canManage: boolean;
  readonly sources: readonly IHouseholdChildSource[];
  readonly viewers: readonly IHouseholdSourceViewer[];
}

export interface IHouseholdLoginChild {
  readonly studentId: string;
  readonly name: string;
}

export interface IHouseholdLogin {
  readonly portalAccountId: string;
  readonly provider: string;
  readonly displayName: string;
  readonly children: readonly IHouseholdLoginChild[];
}

/** GET /api/household/sources — viewer's children only. */
export interface IHouseholdSourcesResponse {
  readonly children: readonly IHouseholdChildSources[];
  readonly logins: readonly IHouseholdLogin[];
}

const SCHOOL_MESSAGE_PROVIDERS = new Set(['parent-square', 'parentsquare', 'parent_square']);

const SCHOOL_MESSAGE_DATA_TYPES = new Set(['messages', 'posts']);

/** Human label for a portal provider id (aeries → Aeries). */
export function sourceDisplayName(provider: string): string {
  const key = provider.trim().toLowerCase().replace(/_/g, '-');
  switch (key) {
    case 'aeries':
      return 'Aeries';
    case 'skyward':
      return 'Skyward';
    case 'canvas':
      return 'Canvas';
    case 'parent-square':
    case 'parentsquare':
      return 'ParentSquare';
    case 'google-classroom':
    case 'google':
      return 'Google Classroom';
    case 'schoology':
      return 'Schoology';
    default:
      return provider.trim() || 'Unknown';
  }
}

export function householdSourceKind(
  provider: string,
  dataTypes: readonly string[] = []
): HouseholdSourceKind {
  const key = provider.trim().toLowerCase().replace(/_/g, '-');
  if (
    SCHOOL_MESSAGE_PROVIDERS.has(key) ||
    SCHOOL_MESSAGE_PROVIDERS.has(provider.trim().toLowerCase())
  ) {
    return 'school_messages';
  }
  if (dataTypes.some((t) => SCHOOL_MESSAGE_DATA_TYPES.has(t))) {
    return 'school_messages';
  }
  return 'gradebook';
}

/** Unique display names, preserving first-seen order. Empty provider strings are skipped. */
export function uniqueSourceDisplayNames(providers: readonly string[]): readonly string[] {
  const names: string[] = [];
  const seen = new Set<string>();
  for (const provider of providers) {
    if (!provider.trim()) continue;
    const name = sourceDisplayName(provider);
    if (seen.has(name)) continue;
    seen.add(name);
    names.push(name);
  }
  return names;
}
