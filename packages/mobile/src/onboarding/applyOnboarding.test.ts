import * as SecureStore from 'expo-secure-store';
import { ConnectedSourceStore } from '../sources/ConnectedSourceStore';
import type { IStudentListItem } from '@scholaracle/contracts';
import { ApiError } from '../api/ApiError';
import { STUDENT_LIMIT_TEXT } from '../plan/studentLimit';
import { applyOnboarding, onboardingErrorText, onboardingLimitNotice } from './applyOnboarding';
import type { IOnboardingState } from './onboardingMachine';
import { createInitialOnboardingState, updateChild } from './onboardingMachine';

function householdState(): IOnboardingState {
  let state = createInitialOnboardingState('logged-in');
  state = updateChild(state, state.children[0]!.key, { name: 'Gabe', grade: '8' });
  state = {
    ...state,
    children: [...state.children, { key: 'c2', name: 'Casey', grade: '6' }],
    provider: 'skyward',
    portalUrl: 'https://skyward.iscorp.com',
    username: 'parent',
    portalPassword: 'mock-school-secret',
  };
  return state;
}

describe('applyOnboarding', () => {
  beforeEach(async () => {
    const AsyncStorage = (await import('@react-native-async-storage/async-storage')).default;
    await AsyncStorage.clear();
    (SecureStore.setItemAsync as jest.Mock).mockClear();
  });

  it('creates each named child, shares one Keychain entry, and unique source ids', async () => {
    const created: IStudentListItem[] = [
      { id: 'mongo-g', userId: 'u1', name: 'Gabe', grade: 8, access: 'owner', peopleCount: 1 },
      { id: 'mongo-c', userId: 'u1', name: 'Casey', grade: 6, access: 'owner', peopleCount: 1 },
    ];
    let i = 0;
    const createStudent = jest.fn(async () => created[i++]!);
    const registerIngestSource = jest.fn(async () => undefined);
    const store = new ConnectedSourceStore();

    const result = await applyOnboarding(householdState(), {
      createStudent,
      registerIngestSource,
      sources: store,
    });

    expect(createStudent).toHaveBeenCalledTimes(2);
    expect(createStudent).toHaveBeenNthCalledWith(1, { name: 'Gabe', grade: 8 });
    expect(createStudent).toHaveBeenNthCalledWith(2, { name: 'Casey', grade: 6 });
    expect(result.students.map((s) => s.name)).toEqual(['Gabe', 'Casey']);

    const sources = await store.list();
    expect(sources).toHaveLength(2);
    expect(new Set(sources.map((s) => s.sourceId)).size).toBe(2);
    expect(sources.every((s) => s.credentialKey === sources[0]?.credentialKey)).toBe(true);
    expect(sources.some((s) => s.studentExternalId === 'default')).toBe(false);
    expect(sources.map((s) => s.studentId).sort()).toEqual(['mongo-c', 'mongo-g']);

    expect(SecureStore.setItemAsync).toHaveBeenCalledWith(expect.any(String), expect.any(String), {
      keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    });
    const credWrites = (SecureStore.setItemAsync as jest.Mock).mock.calls.filter(
      ([key]) => key !== 'slc_portal_login_index'
    );
    expect(credWrites).toHaveLength(1);
    const payload = JSON.parse(credWrites[0]![1] as string) as {
      username: string;
      password: string;
    };
    expect(payload.username).toBe('parent');
    expect(payload.password).toBe('mock-school-secret');
    expect(registerIngestSource).toHaveBeenCalledTimes(2);
  });

  it('never writes studentExternalId default when SIS id is missing', async () => {
    const store = new ConnectedSourceStore();
    await applyOnboarding(householdState(), {
      createStudent: async () => ({
        id: 'mongo-g',
        userId: 'u1',
        name: 'Gabe',
        access: 'owner' as const,
        peopleCount: 1,
      }),
      registerIngestSource: async () => undefined,
      sources: store,
    });
    const sources = await store.list();
    expect(sources[0]?.studentExternalId).toBe('mongo-g');
  });

  it('keeps the first child when a later create hits a plan limit', async () => {
    const store = new ConnectedSourceStore();
    const createStudent = jest
      .fn()
      .mockResolvedValueOnce({ id: 'mongo-g', userId: 'u1', name: 'Gabe', grade: 8 })
      .mockRejectedValueOnce(
        new ApiError('Your free plan allows up to 1 student', 403, 'PLAN_LIMIT_REACHED')
      );

    const result = await applyOnboarding(householdState(), {
      createStudent,
      registerIngestSource: async () => undefined,
      sources: store,
    });

    expect(result.students).toHaveLength(1);
    expect(result.students[0]?.name).toBe('Gabe');
    expect(result.planLimitReached).toBe(true);
    expect(await store.list()).toHaveLength(1);
  });
});

/** What the API sends with the limit: written for the website, never shown by the app. */
const SERVER_LIMIT_TEXT = 'Your free plan allows up to 1 student. Upgrade to add more.';

function limitError(code: 'PLAN_LIMIT_REACHED' | 'PLAN_LIMIT' = 'PLAN_LIMIT_REACHED'): ApiError {
  return new ApiError(SERVER_LIMIT_TEXT, 403, code);
}

const GABE = { id: 'mongo-g', userId: 'u1', name: 'Gabe', grade: 8 };

describe('applyOnboarding at the student limit', () => {
  beforeEach(async () => {
    const AsyncStorage = (await import('@react-native-async-storage/async-storage')).default;
    await AsyncStorage.clear();
  });

  async function runAtLimit(
    getSubscription?: jest.Mock,
    code: 'PLAN_LIMIT_REACHED' | 'PLAN_LIMIT' = 'PLAN_LIMIT_REACHED'
  ): ReturnType<typeof applyOnboarding> {
    return applyOnboarding(householdState(), {
      createStudent: jest.fn().mockResolvedValueOnce(GABE).mockRejectedValueOnce(limitError(code)),
      registerIngestSource: async () => undefined,
      sources: new ConnectedSourceStore(),
      ...(getSubscription ? { getSubscription } : {}),
    });
  }

  it('reads the account’s real limit and says it', async () => {
    const getSubscription = jest.fn(async () => ({
      plan: 'free' as const,
      status: 'active' as const,
      effectivePlan: 'free' as const,
      maxStudents: 1,
    }));

    const result = await runAtLimit(getSubscription);

    expect(getSubscription).toHaveBeenCalledTimes(1);
    expect(result.planLimitReached).toBe(true);
    expect(result.studentLimit).toBe(1);
    expect(onboardingLimitNotice(result)).toBe(
      'This account can have 1 student. Gabe is set up. To add another student, change your membership on the web.'
    );
  });

  it('names every child that was added when the limit is higher than one', async () => {
    let state = householdState();
    state = { ...state, children: [...state.children, { key: 'c3', name: 'Sam', grade: '4' }] };
    const result = await applyOnboarding(state, {
      createStudent: jest
        .fn()
        .mockResolvedValueOnce(GABE)
        .mockResolvedValueOnce({ id: 'mongo-c', userId: 'u1', name: 'Casey', grade: 6 })
        .mockRejectedValueOnce(limitError()),
      registerIngestSource: async () => undefined,
      sources: new ConnectedSourceStore(),
      getSubscription: async () => ({
        plan: 'premium',
        status: 'active',
        effectivePlan: 'premium',
        maxStudents: 2,
      }),
    });

    expect(result.studentLimit).toBe(2);
    expect(onboardingLimitNotice(result)).toBe(
      'This account can have 2 students. Gabe and Casey are set up. To add another student, change your membership on the web.'
    );
  });

  it.each([
    ['the plan cannot be read', jest.fn(async () => Promise.reject(new Error('offline')))],
    [
      'an older server reports no limit',
      jest.fn(async () => ({ plan: 'free', status: 'active', effectivePlan: 'free' })),
    ],
    ['nothing can read the plan', undefined],
  ])('names no number when %s', async (_name, getSubscription) => {
    const result = await runAtLimit(getSubscription);

    expect(result.planLimitReached).toBe(true);
    expect(result.studentLimit).toBeNull();
    const notice = onboardingLimitNotice(result);
    expect(notice).toBe(
      'You are at your student limit. Gabe is set up. To add another student, change your membership on the web.'
    );
    expect(notice).not.toMatch(/\d|\bone\b/i);
  });

  it('also stops cleanly on the ingest route’s code', async () => {
    const result = await runAtLimit(undefined, 'PLAN_LIMIT');
    expect(result.planLimitReached).toBe(true);
    expect(result.students.map((s) => s.name)).toEqual(['Gabe']);
  });

  it('does not read the plan when every child was added', async () => {
    const getSubscription = jest.fn();
    const result = await applyOnboarding(householdState(), {
      createStudent: jest
        .fn()
        .mockResolvedValueOnce(GABE)
        .mockResolvedValueOnce({ id: 'mongo-c', userId: 'u1', name: 'Casey', grade: 6 }),
      registerIngestSource: async () => undefined,
      sources: new ConnectedSourceStore(),
      getSubscription,
    });

    expect(getSubscription).not.toHaveBeenCalled();
    expect(result.planLimitReached).toBe(false);
    expect(result.studentLimit).toBeNull();
    expect(onboardingLimitNotice(result)).toBeNull();
  });

  it('the notice never repeats the server’s sales sentence', async () => {
    const notice = onboardingLimitNotice(await runAtLimit()) ?? '';
    expect(notice).not.toMatch(/upgrade|\bbuy\b|purchase|price|\$\d/i);
  });

  it('when the first child is refused, the error shown is the phone’s own sentence', async () => {
    const err = await applyOnboarding(householdState(), {
      createStudent: jest.fn().mockRejectedValueOnce(limitError()),
      registerIngestSource: async () => undefined,
      sources: new ConnectedSourceStore(),
    }).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(ApiError);
    expect(onboardingErrorText(err)).toBe(STUDENT_LIMIT_TEXT);
    expect(onboardingErrorText(err)).not.toMatch(/upgrade/i);
  });
});

describe('onboardingErrorText', () => {
  it('uses the phone’s sentence for either limit code', () => {
    expect(onboardingErrorText(limitError('PLAN_LIMIT_REACHED'))).toBe(STUDENT_LIMIT_TEXT);
    expect(onboardingErrorText(limitError('PLAN_LIMIT'))).toBe(STUDENT_LIMIT_TEXT);
  });

  it('keeps every other error’s own message', () => {
    expect(onboardingErrorText(new Error('Add at least one child'))).toBe('Add at least one child');
    expect(onboardingErrorText(new ApiError('Server is down', 500, 'INTERNAL'))).toBe(
      'Server is down'
    );
  });

  it('has a fallback for something that is not an error', () => {
    expect(onboardingErrorText('boom')).toBe('Could not finish setup');
  });
});
