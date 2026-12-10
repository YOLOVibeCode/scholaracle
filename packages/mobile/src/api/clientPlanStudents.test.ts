/**
 * Client methods for plan & usage, student edit/remove and server-side source
 * disconnect. fetch is always mocked — these tests never touch the network.
 */

import * as SecureStore from 'expo-secure-store';
import type { ISlcIngestEnvelopeV1 } from '@scholaracle/contracts';
import { STUDENT_LIMIT_TEXT, isStudentLimitError } from '../plan/studentLimit';
import { ScholarmancyApiClient } from './client';
import { ApiError } from './ApiError';

const BASE_URL = 'https://api.test.local';

function makeResponse(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: String(status),
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as unknown as Response;
}

function mockFetch(...responses: Response[]): jest.Mock {
  const fn = jest.fn();
  for (const r of responses) fn.mockResolvedValueOnce(r);
  global.fetch = fn as unknown as typeof fetch;
  return fn;
}

function callAt(fetchMock: jest.Mock, index: number): { url: string; init: RequestInit } {
  const [url, init] = fetchMock.mock.calls[index] as [string, RequestInit];
  return { url, init };
}

describe('ScholarmancyApiClient plan / student / source methods', () => {
  let client: ScholarmancyApiClient;

  beforeEach(() => {
    (SecureStore.getItemAsync as jest.Mock).mockImplementation(async (key: string) =>
      key === 'slc_access_token' ? 'jwt-1' : null
    );
    client = new ScholarmancyApiClient(BASE_URL);
  });

  it('getSubscription unwraps the subscription from the envelope', async () => {
    const sub = { plan: 'premium', status: 'active', effectivePlan: 'premium', maxStudents: 2 };
    const fetchMock = mockFetch(makeResponse(200, { success: true, subscription: sub }));

    await expect(client.getSubscription()).resolves.toEqual(sub);

    const { url, init } = callAt(fetchMock, 0);
    expect(url).toBe(`${BASE_URL}/api/billing/subscription`);
    expect((init.headers as Record<string, string>)['Authorization']).toBe('Bearer jwt-1');
  });

  it('getSubscription surfaces API errors', async () => {
    mockFetch(makeResponse(500, { success: false, error: 'down', code: 'INTERNAL' }));
    await expect(client.getSubscription()).rejects.toBeInstanceOf(ApiError);
  });

  it('updateStudent PUTs the edit body to /api/students/:id', async () => {
    const updated = { id: 'm1', userId: 'u1', name: 'Eva', grade: 8 };
    const fetchMock = mockFetch(makeResponse(200, updated));

    await expect(client.updateStudent('m1', { name: 'Eva', grade: 8 })).resolves.toEqual(updated);

    const { url, init } = callAt(fetchMock, 0);
    expect(url).toBe(`${BASE_URL}/api/students/m1`);
    expect(init.method).toBe('PUT');
    expect(JSON.parse(init.body as string)).toEqual({ name: 'Eva', grade: 8 });
  });

  it('deleteStudent sends DELETE /api/students/:id', async () => {
    const fetchMock = mockFetch(makeResponse(200, { success: true }));

    await client.deleteStudent('m1');

    const { url, init } = callAt(fetchMock, 0);
    expect(url).toBe(`${BASE_URL}/api/students/m1`);
    expect(init.method).toBe('DELETE');
  });

  it('deleteStudent rejects with ApiError carrying the status (404 is distinguishable)', async () => {
    mockFetch(makeResponse(404, { success: false, error: 'Student not found', code: 'NOT_FOUND' }));
    const err = await client.deleteStudent('m1').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(404);
  });

  it('deleteStudentSource sends DELETE with both ids encoded', async () => {
    const fetchMock = mockFetch(makeResponse(200, { success: true }));

    await client.deleteStudentSource('m1', 'local-canvas-school.example.com-m1');

    const { url, init } = callAt(fetchMock, 0);
    expect(url).toBe(`${BASE_URL}/api/students/m1/sources/local-canvas-school.example.com-m1`);
    expect(init.method).toBe('DELETE');
  });

  it('encodes ids that contain reserved characters', async () => {
    const fetchMock = mockFetch(makeResponse(200, { success: true }));
    await client.deleteStudentSource('m 1', 'a/b');
    expect(callAt(fetchMock, 0).url).toBe(`${BASE_URL}/api/students/m%201/sources/a%2Fb`);
  });
});

/**
 * At its student limit the API answers 403 with a code and a sentence written for the website
 * ("… Upgrade to add more."). The app sells nothing: the error keeps the code and carries the
 * phone's own sentence, so no screen can show the server's.
 */
describe('student limit: the phone words its own message', () => {
  const SERVER_TEXT = 'Your free plan allows up to 1 student. Upgrade to add more.';
  let client: ScholarmancyApiClient;

  beforeEach(() => {
    (SecureStore.getItemAsync as jest.Mock).mockImplementation(async (key: string) =>
      key === 'slc_access_token' ? 'jwt-1' : null
    );
    client = new ScholarmancyApiClient(BASE_URL);
  });

  it('createStudent: 403 PLAN_LIMIT_REACHED keeps the code, not the server text', async () => {
    const fetchMock = mockFetch(
      makeResponse(403, {
        success: false,
        error: SERVER_TEXT,
        code: 'PLAN_LIMIT_REACHED',
        currentPlan: 'free',
        maxStudents: 1,
        currentCount: 1,
      })
    );

    const err = await client.createStudent({ name: 'Casey' }).catch((e: unknown) => e);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(callAt(fetchMock, 0).url).toBe(`${BASE_URL}/api/students`);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(403);
    expect((err as ApiError).code).toBe('PLAN_LIMIT_REACHED');
    expect((err as ApiError).message).toBe(STUDENT_LIMIT_TEXT);
    expect((err as ApiError).message).not.toMatch(/upgrade/i);
    expect(isStudentLimitError(err)).toBe(true);
  });

  it('uploadEnvelope: 403 PLAN_LIMIT from the ingest route is worded the same way', async () => {
    const envelope = {
      run: { runId: 'run-1' },
      source: { sourceId: 'src-1' },
      ops: [],
    } as unknown as ISlcIngestEnvelopeV1;
    // A connector token is already saved, so the only calls are the run and its envelope.
    (SecureStore.getItemAsync as jest.Mock).mockImplementation(async (key: string) =>
      key === 'slc_connector_token_v2'
        ? JSON.stringify({ token: 'connector-1', mintedAt: 1 })
        : null
    );
    const fetchMock = mockFetch(
      makeResponse(200, { runId: 'run-1' }),
      makeResponse(403, { success: false, error: SERVER_TEXT, code: 'PLAN_LIMIT' })
    );

    const err = await client.uploadEnvelope(envelope, 'connector-1').catch((e: unknown) => e);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(callAt(fetchMock, 0).url).toBe(`${BASE_URL}/api/ingest/v1/runs`);
    expect(callAt(fetchMock, 1).url).toBe(`${BASE_URL}/api/ingest/v1/runs/run-1/envelope`);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).code).toBe('PLAN_LIMIT');
    expect((err as ApiError).message).toBe(STUDENT_LIMIT_TEXT);
    expect(isStudentLimitError(err)).toBe(true);
  });

  it('keeps the request id for support', async () => {
    mockFetch(
      makeResponse(403, {
        success: false,
        error: SERVER_TEXT,
        code: 'PLAN_LIMIT_REACHED',
        requestId: 'req-9',
      })
    );
    const err = await client.createStudent({ name: 'Casey' }).catch((e: unknown) => e);
    expect((err as ApiError).requestId).toBe('req-9');
  });

  it('every other refusal still carries the server’s own message', async () => {
    mockFetch(makeResponse(403, { success: false, error: 'Not yours', code: 'FORBIDDEN' }));
    const forbidden = await client.createStudent({ name: 'Casey' }).catch((e: unknown) => e);
    expect((forbidden as ApiError).message).toBe('Not yours');
    expect(isStudentLimitError(forbidden)).toBe(false);

    // Same code, different status: a different refusal, which the app never asks for.
    mockFetch(makeResponse(409, { success: false, error: 'Remove students', code: 'PLAN_LIMIT' }));
    const conflict = await client.createStudent({ name: 'Casey' }).catch((e: unknown) => e);
    expect((conflict as ApiError).message).toBe('Remove students');
    expect(isStudentLimitError(conflict)).toBe(false);
  });
});
