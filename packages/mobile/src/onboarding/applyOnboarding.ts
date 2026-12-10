/**
 * Persist the first-run household: students on the server, one Keychain
 * credential, and one connected source per child. Portal passwords never
 * leave the device.
 */

import type {
  IIngestSourceRegisterRequest,
  IStudentCreateRequest,
  IStudentListItem,
  ISubscriptionWire,
} from '@scholaracle/contracts';
import { studentsAllowed } from '../plan/planViewModel';
import { STUDENT_LIMIT_TEXT, isStudentLimitError, studentLimitNotice } from '../plan/studentLimit';
import {
  ADAPTER_IDS,
  buildCredentialKey,
  sourceIdForStudent,
  type IConnectedSourceStore,
} from '../sources/ConnectedSourceStore';
import {
  registerHouseholdBinding,
  type IHouseholdBindingRegistrar,
} from '../sources/registerHouseholdBinding';
import { portalLoginStore } from '../credentials/portalLoginStore';
import { extractHostname } from '../utils/urlNormalize';
import {
  namedChildDrafts,
  type IOnboardingState,
  type OnboardingProvider,
} from './onboardingMachine';

export interface IOnboardingStudentWriter {
  createStudent(request: IStudentCreateRequest): Promise<IStudentListItem>;
}

export interface IOnboardingSourceRegistrar {
  registerIngestSource(source: IIngestSourceRegisterRequest): Promise<void>;
}

export interface IApplyOnboardingDeps {
  readonly createStudent: IOnboardingStudentWriter['createStudent'];
  readonly registerIngestSource: IOnboardingSourceRegistrar['registerIngestSource'];
  readonly upsertPortalAccount?: IHouseholdBindingRegistrar['upsertPortalAccount'];
  readonly upsertPortalBinding?: IHouseholdBindingRegistrar['upsertPortalBinding'];
  /**
   * Read the account's plan. Called only after the student limit stopped a child from being
   * added, to learn the real limit for the notice. A failure here is not an onboarding failure.
   */
  readonly getSubscription?: () => Promise<ISubscriptionWire>;
  readonly sources: IConnectedSourceStore;
}

export interface IApplyOnboardingResult {
  readonly students: readonly IStudentListItem[];
  readonly planLimitReached: boolean;
  /**
   * The account's student limit, when the limit was reached and the phone could read it.
   * Null otherwise (not reached, unlimited, not reported, or the read failed).
   */
  readonly studentLimit: number | null;
}

function parseGrade(raw: string): number | undefined {
  const n = Number.parseInt(raw.trim(), 10);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

async function readStudentLimit(
  getSubscription: IApplyOnboardingDeps['getSubscription']
): Promise<number | null> {
  if (!getSubscription) return null;
  try {
    return studentsAllowed(await getSubscription());
  } catch {
    return null;
  }
}

/**
 * The notice under "Stay in the loop" when the student limit kept a child from being added.
 * Null when every child was added.
 */
export function onboardingLimitNotice(result: IApplyOnboardingResult): string | null {
  if (!result.planLimitReached) return null;
  return studentLimitNotice({
    allowed: result.studentLimit,
    studentNames: result.students.map((student) => student.name),
  });
}

/**
 * What the wizard shows when saving failed. The student limit gets the phone's own sentence,
 * whatever text the server sent with it.
 */
export function onboardingErrorText(err: unknown): string {
  if (isStudentLimitError(err)) return STUDENT_LIMIT_TEXT;
  return err instanceof Error ? err.message : 'Could not finish setup';
}

export async function applyOnboarding(
  state: IOnboardingState,
  deps: IApplyOnboardingDeps
): Promise<IApplyOnboardingResult> {
  const provider = state.provider;
  if (!provider) {
    throw new Error('Select a school system before saving');
  }
  const portalUrl = state.portalUrl.trim();
  const institutionExternalId = extractHostname(portalUrl);
  if (institutionExternalId === '') {
    throw new Error('Enter a full portal address like https://school.example.com');
  }

  const credentialKey = buildCredentialKey(provider, portalUrl);
  await portalLoginStore.save(credentialKey, {
    username: state.username.trim(),
    password: state.portalPassword,
    baseUrl: portalUrl,
    provider,
    loginMethod: 'password',
    fillEnabled: false,
  });

  const adapterId = ADAPTER_IDS[provider] ?? `com.${provider}`;
  const students: IStudentListItem[] = [];
  let planLimitReached = false;

  for (const child of namedChildDrafts(state)) {
    const grade = parseGrade(child.grade);
    let created: IStudentListItem;
    try {
      created = await deps.createStudent({
        name: child.name.trim(),
        ...(grade != null ? { grade } : {}),
      });
    } catch (err: unknown) {
      if (isStudentLimitError(err) && students.length > 0) {
        planLimitReached = true;
        break;
      }
      throw err;
    }
    students.push(created);
    const studentMongoId = created.id;
    const studentExternalId = created.studentId ?? studentMongoId;
    const sourceId = sourceIdForStudent(provider, institutionExternalId, studentMongoId);
    const connected = {
      provider,
      adapterId,
      baseUrl: portalUrl,
      sourceId,
      credentialKey,
      studentExternalId,
      institutionExternalId,
      studentId: studentMongoId,
      adapterVersion: '0.1.0',
    } as const;
    const displayName = `${providerLabel(provider)} (${institutionExternalId})`;
    let portalAccountId: string | undefined;
    if (deps.upsertPortalAccount && deps.upsertPortalBinding) {
      try {
        portalAccountId = await registerHouseholdBinding({
          source: connected,
          displayName,
          registrar: {
            upsertPortalAccount: deps.upsertPortalAccount,
            upsertPortalBinding: deps.upsertPortalBinding,
            registerIngestSource: deps.registerIngestSource,
          },
        });
      } catch {
        // Sync-time binding registration can heal offline onboarding.
      }
    } else {
      try {
        await deps.registerIngestSource({
          sourceId,
          provider,
          adapterId,
          displayName,
          portalBaseUrl: portalUrl,
        });
      } catch {
        // Sync-time re-register heals this.
      }
    }
    await deps.sources.upsert({ ...connected, portalAccountId });
  }

  if (students.length === 0) {
    throw new Error('Add at least one child');
  }

  const studentLimit = planLimitReached ? await readStudentLimit(deps.getSubscription) : null;

  return { students, planLimitReached, studentLimit };
}

function providerLabel(provider: OnboardingProvider): string {
  if (provider === 'canvas') return 'Canvas LMS';
  if (provider === 'skyward') return 'Skyward Family Access';
  return 'Aeries Parent Portal';
}
