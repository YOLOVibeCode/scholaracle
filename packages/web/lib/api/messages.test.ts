import { messagesApi } from './messages';
import { ApiClientError } from './client';

function fakeResponse(body: unknown, status = 200): Response {
  const isOk = status >= 200 && status < 300;
  return {
    ok: isOk,
    status,
    json: () => Promise.resolve(body),
    headers: new Headers(),
    redirected: false,
    statusText: isOk ? 'OK' : 'Error',
    type: 'basic' as ResponseType,
    url: '',
    clone: function () {
      return this as Response;
    },
    body: null,
    bodyUsed: false,
    arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)),
    blob: () => Promise.resolve(new Blob()),
    formData: () => Promise.resolve(new FormData()),
    text: () => Promise.resolve(JSON.stringify(body)),
    bytes: () => Promise.resolve(new Uint8Array()),
  } as Response;
}

const BASE = 'http://localhost:2801/api';

const SUMMARY = {
  id: '65a000000000000000000001',
  channel: 'sms',
  kind: 'text_summary',
  preview: 'Scholarmancy: Maya has 2 missing assignments',
  students: [{ id: '65b000000000000000000001', firstName: 'Maya' }],
  status: 'delivered',
  createdAt: '2026-12-04T15:00:00.000Z',
  sentAt: '2026-12-04T15:00:01.000Z',
  deliveredAt: '2026-12-04T15:00:04.000Z',
};

describe('messagesApi', () => {
  let fetchSpy: jest.SpyInstance;

  beforeEach(() => {
    fetchSpy = jest.spyOn(globalThis, 'fetch').mockResolvedValue(fakeResponse({}));
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (globalThis as any).window = undefined;
  });

  afterEach(() => {
    fetchSpy.mockRestore();
  });

  describe('list', () => {
    it('GETs /me/messages with no query when nothing is asked for', async () => {
      const body = { success: true, data: [SUMMARY], nextCursor: null };
      fetchSpy.mockResolvedValue(fakeResponse(body));

      const result = await messagesApi.list();

      expect(fetchSpy).toHaveBeenCalledWith(
        `${BASE}/me/messages`,
        expect.objectContaining({ method: 'GET' })
      );
      expect(result).toEqual(body);
    });

    it('passes cursor, limit, child, channel and kind, encoded', async () => {
      fetchSpy.mockResolvedValue(fakeResponse({ success: true, data: [], nextCursor: null }));

      await messagesApi.list({
        cursor: 'abc+/=',
        limit: 5,
        studentId: '65b000000000000000000001',
        channel: 'email',
        kind: 'missing_summary',
      });

      expect(fetchSpy).toHaveBeenCalledWith(
        `${BASE}/me/messages?cursor=abc%2B%2F%3D&limit=5&studentId=65b000000000000000000001&channel=email&kind=missing_summary`,
        expect.objectContaining({ method: 'GET' })
      );
    });

    it('leaves out empty values', async () => {
      fetchSpy.mockResolvedValue(fakeResponse({ success: true, data: [], nextCursor: null }));

      await messagesApi.list({ cursor: '', studentId: '' });

      expect(fetchSpy).toHaveBeenCalledWith(`${BASE}/me/messages`, expect.anything());
    });

    it('returns the next cursor as the server gave it', async () => {
      fetchSpy.mockResolvedValue(
        fakeResponse({ success: true, data: [SUMMARY], nextCursor: 'next-page' })
      );

      const result = await messagesApi.list({ limit: 1 });

      expect(result.nextCursor).toBe('next-page');
      expect(result.data).toHaveLength(1);
    });

    it('throws the 404 for a child the caller cannot see', async () => {
      fetchSpy.mockResolvedValue(
        fakeResponse({ success: false, error: 'Student not found', code: 'NOT_FOUND' }, 404)
      );

      await expect(messagesApi.list({ studentId: '65b000000000000000000009' })).rejects.toEqual(
        expect.objectContaining({ status: 404, message: 'Student not found' })
      );
    });
  });

  describe('get', () => {
    it('GETs /me/messages/:id', async () => {
      const body = {
        success: true,
        data: { ...SUMMARY, content: 'Scholarmancy: Maya has 2 missing assignments\nMath' },
      };
      fetchSpy.mockResolvedValue(fakeResponse(body));

      const result = await messagesApi.get('65a000000000000000000001');

      expect(fetchSpy).toHaveBeenCalledWith(
        `${BASE}/me/messages/65a000000000000000000001`,
        expect.objectContaining({ method: 'GET' })
      );
      expect(result).toEqual(body);
    });

    it('encodes the id, so a path cannot be smuggled in', async () => {
      fetchSpy.mockResolvedValue(fakeResponse({ success: true, data: SUMMARY }));

      await messagesApi.get('../settings');

      expect(fetchSpy).toHaveBeenCalledWith(
        `${BASE}/me/messages/..%2Fsettings`,
        expect.anything()
      );
    });

    it('throws an ApiClientError with 404 for a message that is not the caller’s', async () => {
      fetchSpy.mockResolvedValue(
        fakeResponse({ success: false, error: 'Message not found', code: 'NOT_FOUND' }, 404)
      );

      const failure = messagesApi.get('65a000000000000000000002');

      await expect(failure).rejects.toBeInstanceOf(ApiClientError);
      await expect(failure).rejects.toEqual(expect.objectContaining({ status: 404 }));
    });
  });
});
