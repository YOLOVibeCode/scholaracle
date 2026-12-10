import { ApiClient, ApiClientError } from './client';
import { SessionExpiredRedirectError } from '@/lib/auth/clearParentSession';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Build a minimal Response-like object that `fetch` would return. */
function fakeResponse(
  body: unknown,
  status = 200,
  ok?: boolean,
): Response {
  const isOk = ok ?? (status >= 200 && status < 300);
  return {
    ok: isOk,
    status,
    json: () => Promise.resolve(body),
    headers: new Headers(),
    redirected: false,
    statusText: isOk ? 'OK' : 'Error',
    type: 'basic' as ResponseType,
    url: '',
    clone: () => fakeResponse(body, status, isOk),
    body: null,
    bodyUsed: false,
    arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)),
    blob: () => Promise.resolve(new Blob()),
    formData: () => Promise.resolve(new FormData()),
    text: () => Promise.resolve(JSON.stringify(body)),
    bytes: () => Promise.resolve(new Uint8Array()),
  } as Response;
}

// ---------------------------------------------------------------------------
// Test suite
// ---------------------------------------------------------------------------

describe('ApiClient', () => {
  let client: ApiClient;
  let fetchSpy: jest.SpyInstance;

  beforeEach(() => {
    client = new ApiClient('https://api.test');
    fetchSpy = jest.spyOn(globalThis, 'fetch').mockResolvedValue(fakeResponse({ ok: true }));

    // Simulate a non-browser environment (no window.localStorage)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (globalThis as any).window = undefined;
  });

  afterEach(() => {
    fetchSpy.mockRestore();
  });

  // -------------------------------------------------------------------------
  // URL construction
  // -------------------------------------------------------------------------

  it('constructs GET request with correct URL', async () => {
    await client.get('/users');
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://api.test/users',
      expect.objectContaining({ method: 'GET' }),
    );
  });

  it('constructs POST request with correct URL and body', async () => {
    const payload = { name: 'Alice' };
    await client.post('/users', payload);
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://api.test/users',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    );
  });

  it('constructs PUT request with correct URL and body', async () => {
    const payload = { name: 'Bob' };
    await client.put('/users/1', payload);
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://api.test/users/1',
      expect.objectContaining({
        method: 'PUT',
        body: JSON.stringify(payload),
      }),
    );
  });

  it('constructs DELETE request with correct URL', async () => {
    await client.delete('/users/1');
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://api.test/users/1',
      expect.objectContaining({ method: 'DELETE' }),
    );
  });

  it('DELETE sends body when provided', async () => {
    const payload = { reason: 'test' };
    await client.delete('/users/1', payload);
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://api.test/users/1',
      expect.objectContaining({
        method: 'DELETE',
        body: JSON.stringify(payload),
      }),
    );
  });

  // -------------------------------------------------------------------------
  // Headers
  // -------------------------------------------------------------------------

  it('sends Content-Type application/json by default', async () => {
    await client.get('/test');
    const headers = fetchSpy.mock.calls[0][1].headers as Record<string, string>;
    expect(headers['Content-Type']).toBe('application/json');
  });

  it('sends Authorization header when token is set', async () => {
    client.setToken('my-jwt');
    await client.get('/test');
    const headers = fetchSpy.mock.calls[0][1].headers as Record<string, string>;
    expect(headers['Authorization']).toBe('Bearer my-jwt');
  });

  it('does not send Authorization header when no token', async () => {
    await client.get('/test');
    const headers = fetchSpy.mock.calls[0][1].headers as Record<string, string>;
    expect(headers['Authorization']).toBeUndefined();
  });

  // -------------------------------------------------------------------------
  // Admin token mode
  // -------------------------------------------------------------------------

  it('reads adminToken from localStorage when useAdminToken is true', async () => {
    // Simulate browser with localStorage
    const mockStorage: Record<string, string> = { adminToken: 'admin-jwt-123' };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (globalThis as any).window = {};
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (globalThis as any).localStorage = {
      getItem: (key: string) => mockStorage[key] ?? null,
      setItem: (key: string, value: string) => { mockStorage[key] = value; },
      removeItem: (key: string) => { delete mockStorage[key]; },
    };

    await client.get('/admin/data', true);
    const headers = fetchSpy.mock.calls[0][1].headers as Record<string, string>;
    expect(headers['Authorization']).toBe('Bearer admin-jwt-123');
  });

  // -------------------------------------------------------------------------
  // Response parsing
  // -------------------------------------------------------------------------

  it('parses JSON response body', async () => {
    const responseData = { id: 1, name: 'Alice' };
    fetchSpy.mockResolvedValue(fakeResponse(responseData));

    const result = await client.get<{ id: number; name: string }>('/users/1');
    expect(result).toEqual(responseData);
  });

  // -------------------------------------------------------------------------
  // Error handling
  // -------------------------------------------------------------------------

  it('throws ApiClientError on non-OK response with JSON error body', async () => {
    fetchSpy.mockResolvedValue(
      fakeResponse({ success: false, error: 'Not found', code: 'NOT_FOUND' }, 404),
    );

    await expect(client.get('/missing')).rejects.toThrow(ApiClientError);
    try {
      await client.get('/missing');
    } catch (err) {
      const apiErr = err as ApiClientError;
      expect(apiErr.message).toBe('Not found');
      expect(apiErr.status).toBe(404);
      expect(apiErr.code).toBe('NOT_FOUND');
    }
  });

  it('throws ApiClientError with HTTP status when error body is not JSON', async () => {
    const badResponse = {
      ok: false,
      status: 500,
      json: () => Promise.reject(new Error('not json')),
      headers: new Headers(),
      redirected: false,
      statusText: 'Error',
      type: 'basic' as ResponseType,
      url: '',
      clone: () => badResponse,
      body: null,
      bodyUsed: false,
      arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)),
      blob: () => Promise.resolve(new Blob()),
      formData: () => Promise.resolve(new FormData()),
      text: () => Promise.resolve(''),
      bytes: () => Promise.resolve(new Uint8Array()),
    } as Response;

    fetchSpy.mockResolvedValue(badResponse);

    await expect(client.get('/broken')).rejects.toThrow(ApiClientError);
    try {
      await client.get('/broken');
    } catch (err) {
      const apiErr = err as ApiClientError;
      expect(apiErr.message).toBe('HTTP 500');
      expect(apiErr.status).toBe(500);
    }
  });

  // -------------------------------------------------------------------------
  // Token management
  // -------------------------------------------------------------------------

  it('getToken returns null initially', () => {
    expect(client.getToken()).toBeNull();
  });

  it('setToken / getToken round-trips', () => {
    client.setToken('abc');
    expect(client.getToken()).toBe('abc');
    client.setToken(null);
    expect(client.getToken()).toBeNull();
  });

  // -------------------------------------------------------------------------
  // Custom request method
  // -------------------------------------------------------------------------

  it('request() forwards arbitrary options', async () => {
    await client.request('/custom', { method: 'PATCH', body: '{}' });
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://api.test/custom',
      expect.objectContaining({ method: 'PATCH', body: '{}' }),
    );
  });

  // -------------------------------------------------------------------------
  // Error normalization (trapped errors, no raw browser/parse messages)
  // -------------------------------------------------------------------------

  it('normalizes fetch rejections to NETWORK_ERROR with a friendly message', async () => {
    fetchSpy.mockRejectedValue(new TypeError('Failed to fetch'));

    try {
      await client.get('/anything');
      throw new Error('expected throw');
    } catch (err) {
      const apiErr = err as ApiClientError;
      expect(apiErr).toBeInstanceOf(ApiClientError);
      expect(apiErr.code).toBe('NETWORK_ERROR');
      expect(apiErr.status).toBe(0);
      expect(apiErr.message).toBe(
        'Unable to reach the server. Check your connection and try again.'
      );
    }
  });

  it('normalizes malformed success bodies to PARSE_ERROR', async () => {
    const badJson = fakeResponse({ ok: true });
    (badJson as { json: () => Promise<unknown> }).json = () =>
      Promise.reject(new SyntaxError('Unexpected token < in JSON'));
    fetchSpy.mockResolvedValue(badJson);

    try {
      await client.get('/html-page');
      throw new Error('expected throw');
    } catch (err) {
      const apiErr = err as ApiClientError;
      expect(apiErr).toBeInstanceOf(ApiClientError);
      expect(apiErr.code).toBe('PARSE_ERROR');
      expect(apiErr.message).not.toContain('Unexpected token');
    }
  });

  it('carries the x-request-id header onto ApiClientError', async () => {
    const errorResponse = fakeResponse({ success: false, error: 'Nope', code: 'FORBIDDEN' }, 403);
    (errorResponse as { headers: Headers }).headers = new Headers({
      'x-request-id': 'req-abc-123',
    });
    fetchSpy.mockResolvedValue(errorResponse);

    try {
      await client.get('/forbidden');
      throw new Error('expected throw');
    } catch (err) {
      const apiErr = err as ApiClientError;
      expect(apiErr.requestId).toBe('req-abc-123');
      expect(apiErr.code).toBe('FORBIDDEN');
      expect(apiErr.status).toBe(403);
    }
  });

  it('falls back to the requestId in the error body when the header is absent', async () => {
    fetchSpy.mockResolvedValue(
      fakeResponse({ success: false, error: 'Boom', requestId: 'req-body-9' }, 500)
    );

    try {
      await client.get('/failing');
      throw new Error('expected throw');
    } catch (err) {
      expect((err as ApiClientError).requestId).toBe('req-body-9');
    }
  });

  // -------------------------------------------------------------------------
  // 401 session expiry (browser)
  // -------------------------------------------------------------------------

  describe('401 session expiry', () => {
    let locationHref: string;
    const mockStorage: Record<string, string> = {};

    beforeEach(() => {
      locationHref = '';
      for (const key of Object.keys(mockStorage)) {
        delete mockStorage[key];
      }
      mockStorage['auth_token'] = 'jwt-expired';
      mockStorage['refresh_token'] = 'refresh-dead';
      mockStorage['remember_me'] = 'true';

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (globalThis as any).window = {
        location: {
          get href() {
            return locationHref;
          },
          set href(value: string) {
            locationHref = value;
          },
        },
      };
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (globalThis as any).localStorage = {
        getItem: (key: string) => mockStorage[key] ?? null,
        setItem: (key: string, value: string) => {
          mockStorage[key] = value;
        },
        removeItem: (key: string) => {
          delete mockStorage[key];
        },
      };
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (globalThis as any).sessionStorage = {
        getItem: (key: string) => mockStorage[`session:${key}`] ?? null,
        setItem: (key: string, value: string) => {
          mockStorage[`session:${key}`] = value;
        },
        removeItem: (key: string) => {
          delete mockStorage[`session:${key}`];
        },
      };
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (globalThis as any).document = { cookie: '' };
    });

    afterEach(() => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (globalThis as any).window = undefined;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (globalThis as any).localStorage = undefined;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (globalThis as any).sessionStorage = undefined;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (globalThis as any).document = undefined;
    });

    it('clears session and redirects when refresh fails after 401', async () => {
      client.setToken('jwt-expired');
      client.setRefreshToken('refresh-dead');
      fetchSpy
        .mockResolvedValueOnce(
          fakeResponse({ success: false, error: 'Unauthorized' }, 401),
        )
        .mockResolvedValueOnce(
          fakeResponse({ success: false, error: 'Unauthorized' }, 401),
        );

      await expect(client.get('/students')).rejects.toBeInstanceOf(SessionExpiredRedirectError);
      expect(locationHref).toBe('/login?reason=session_expired');
      expect(mockStorage['auth_token']).toBeUndefined();
      expect(mockStorage['refresh_token']).toBeUndefined();
      expect(client.getToken()).toBeNull();
    });

    it('remembers the reason so /login can still show it when the redirect loses to a reload in flight', async () => {
      client.setToken('jwt-expired');
      fetchSpy.mockResolvedValue(fakeResponse({ success: false, error: 'Unauthorized' }, 401));

      await expect(client.get('/alerts-api')).rejects.toBeInstanceOf(SessionExpiredRedirectError);
      expect(mockStorage['session:session_redirect_reason']).toBe('session_expired');
      expect(locationHref).toBe('/login?reason=session_expired');
    });

    it('redirects from whichever request the 401 lands on, not only the first one in flight', async () => {
      client.setToken('jwt-expired');
      client.setRefreshToken('refresh-dead');
      fetchSpy.mockImplementation((input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/sharing/invites/pending')) return Promise.resolve(fakeResponse([]));
        return Promise.resolve(fakeResponse({ success: false, error: 'Unauthorized' }, 401));
      });

      const [pending, students] = await Promise.allSettled([
        client.get('/sharing/invites/pending'),
        client.get('/students'),
      ]);

      expect(pending.status).toBe('fulfilled');
      expect(students.status).toBe('rejected');
      expect((students as PromiseRejectedResult).reason).toBeInstanceOf(SessionExpiredRedirectError);
      expect(locationHref).toBe('/login?reason=session_expired');
      expect(mockStorage['auth_token']).toBeUndefined();
      expect(mockStorage['session:session_redirect_reason']).toBe('session_expired');
    });

    it('does not redirect on 401 for login attempts', async () => {
      fetchSpy.mockResolvedValue(
        fakeResponse({ success: false, error: 'Invalid credentials' }, 401),
      );

      await expect(client.post('/auth/login', { email: 'a', password: 'b' })).rejects.toThrow(
        ApiClientError
      );
      expect(locationHref).toBe('');
    });

    // The sign-in page asks this for a parent the browser still remembers.
    describe('renewSession', () => {
      it('stores the new sign-in and says yes', async () => {
        fetchSpy.mockResolvedValueOnce(
          fakeResponse({ success: true, token: 'jwt-new', refreshToken: 'refresh-new', rememberMe: true }),
        );

        await expect(client.renewSession()).resolves.toBe(true);

        expect(fetchSpy).toHaveBeenCalledTimes(1);
        expect(fetchSpy.mock.calls[0]?.[0]).toBe('https://api.test/auth/refresh');
        expect(mockStorage['auth_token']).toBe('jwt-new');
        expect(mockStorage['refresh_token']).toBe('refresh-new');
        expect(client.getToken()).toBe('jwt-new');
      });

      it('says no and ends nothing when the API refuses', async () => {
        fetchSpy.mockResolvedValueOnce(fakeResponse({ success: false, error: 'Unauthorized' }, 401));

        await expect(client.renewSession()).resolves.toBe(false);

        expect(locationHref).toBe('');
        expect(mockStorage['refresh_token']).toBe('refresh-dead');
        expect(mockStorage['session:session_redirect_reason']).toBeUndefined();
      });

      it('says no when the API cannot be reached', async () => {
        fetchSpy.mockRejectedValueOnce(new TypeError('Failed to fetch'));

        await expect(client.renewSession()).resolves.toBe(false);
        expect(locationHref).toBe('');
      });

      it('does not call the API when no sign-in is remembered', async () => {
        delete mockStorage['refresh_token'];

        await expect(client.renewSession()).resolves.toBe(false);
        expect(fetchSpy).not.toHaveBeenCalled();
      });

      it('makes one call when asked twice at once', async () => {
        fetchSpy.mockResolvedValue(fakeResponse({ success: true, token: 'jwt-new' }));

        const [first, second] = await Promise.all([client.renewSession(), client.renewSession()]);

        expect(first).toBe(true);
        expect(second).toBe(true);
        expect(fetchSpy).toHaveBeenCalledTimes(1);
      });
    });
  });
});
