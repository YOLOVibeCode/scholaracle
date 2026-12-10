/**
 * SyncOrchestrator unit tests — stub IScraperResolver (ISP). Package-level
 * mocks of runCanvasRecipe cannot reach runClientScrape's internal imports.
 */

import type { ISlcDeltaOp } from '@scholaracle/contracts';
import {
  FakePageDriver,
  type IScraperResolver,
  type IScraperModule,
} from '@scholaracle/scraper-core';
import { runSyncPipeline, SyncError } from './SyncOrchestrator';
import { describeSyncFailure } from './loginDetect';
import { ApiError } from '../api/ApiError';
import type { IEnvelopeUploader, IRunRecorder } from '../api/interfaces';
import { STUDENT_LIMIT_TEXT, STUDENT_LIMIT_TITLE, isStudentLimitError } from '../plan/studentLimit';

const NOW = '2026-01-15T10:00:00.000Z';

function courseOp(): ISlcDeltaOp {
  return {
    op: 'upsert',
    entity: 'course',
    key: {
      provider: 'canvas',
      adapterId: 'com.instructure.canvas',
      studentExternalId: 'stu-1',
      institutionExternalId: 'school.instructure.com',
      externalId: 'canvas-course-101',
    },
    observedAt: NOW,
    record: { title: 'Algebra 1', teacherName: 'Chang', period: '4' },
  };
}

function stubResolver(opts: {
  scrape?: () => Promise<Record<string, unknown>>;
  transform?: () => ISlcDeltaOp[];
}): IScraperResolver {
  const module: IScraperModule = {
    metadata: {
      id: 'canvas',
      name: 'Canvas',
      adapterId: 'com.instructure.canvas',
      version: '0.1.0',
      hosts: ['*.instructure.com'],
      entities: ['course'],
      entry: 'builtin:canvas',
      publisher: 'scholaracle',
    },
    scrape: opts.scrape ?? (async () => ({ user: 'Test Student', courses: [], timestamp: NOW })),
    transform: opts.transform ?? (() => [courseOp()]),
  };
  return {
    async resolve() {
      return { module, canRun: true, checkErrors: [] };
    },
  };
}

describe('runSyncPipeline', () => {
  const config = {
    provider: 'canvas' as const,
    adapterId: 'com.instructure.canvas',
    baseUrl: 'https://school.instructure.com',
    studentExternalId: 'stu-1',
    institutionExternalId: 'school.instructure.com',
    sourceId: 'src-1',
    adapterVersion: '0.1.0',
  };

  function makeRecorder(): IRunRecorder & { starts: number; fails: number; successes: number } {
    const r = {
      starts: 0,
      fails: 0,
      successes: 0,
      startRun: jest.fn(async () => {
        r.starts += 1;
      }),
      addPhase: jest.fn(async () => undefined),
      completeRun: jest.fn(async (_id, result) => {
        if (result.status === 'failed') r.fails += 1;
        if (result.status === 'success') r.successes += 1;
      }),
    };
    return r;
  }

  function makeUploader(failUpload = false): IEnvelopeUploader {
    return {
      uploadEnvelope: jest.fn(async () => {
        if (failUpload) throw new Error('Upload failed');
      }),
      reportRunFailure: jest.fn(async () => undefined),
      uploadRunSkeleton: jest.fn(async () => undefined),
    };
  }

  it('should complete a happy-path canvas sync', async () => {
    const recorder = makeRecorder();
    const uploader = makeUploader();
    const driver = new FakePageDriver({ initialUrl: config.baseUrl });
    await runSyncPipeline(driver, config, uploader, 'token', recorder, undefined, {
      resolver: stubResolver({}),
    });
    expect(recorder.starts).toBe(1);
    expect(recorder.successes).toBe(1);
    expect(uploader.uploadEnvelope).toHaveBeenCalled();
  });

  it('should record failure when upload throws', async () => {
    const recorder = makeRecorder();
    const uploader = makeUploader(true);
    const driver = new FakePageDriver({ initialUrl: config.baseUrl });
    await expect(
      runSyncPipeline(driver, config, uploader, 'token', recorder, undefined, {
        resolver: stubResolver({}),
      })
    ).rejects.toThrow(/Upload failed/);
    expect(recorder.fails).toBe(1);
  });

  it('should record failure when validation fails', async () => {
    const recorder = makeRecorder();
    const uploader = makeUploader();
    const driver = new FakePageDriver({ initialUrl: config.baseUrl });
    await expect(
      runSyncPipeline(driver, config, uploader, 'token', recorder, undefined, {
        resolver: stubResolver({
          transform: () => [
            {
              op: 'upsert',
              entity: 'assignment',
              key: {
                provider: 'canvas',
                adapterId: 'com.instructure.canvas',
                externalId: 'bad',
              },
              observedAt: NOW,
              record: {},
            },
          ],
        }),
      })
    ).rejects.toThrow(/validation failed/);
    expect(recorder.fails).toBe(1);
  });

  describe('SyncError phases', () => {
    async function captureError(
      uploader: IEnvelopeUploader,
      recorder: IRunRecorder,
      resolver: IScraperResolver
    ): Promise<unknown> {
      const driver = new FakePageDriver({ initialUrl: config.baseUrl });
      return runSyncPipeline(driver, config, uploader, 'token', recorder, undefined, {
        resolver,
      }).then(
        () => {
          throw new Error('expected pipeline to reject');
        },
        (err: unknown) => err
      );
    }

    it('does not upload a skeleton when scrape succeeds', async () => {
      const uploader = makeUploader();
      const driver = new FakePageDriver({ initialUrl: config.baseUrl });
      await runSyncPipeline(driver, config, uploader, 'token', makeRecorder(), undefined, {
        resolver: stubResolver({}),
      });
      expect(uploader.uploadRunSkeleton).not.toHaveBeenCalled();
    });

    it('should tag scrape failures as phase "portal" and preserve the cause', async () => {
      const underlying = new Error('portal timed out');
      const err = await captureError(
        makeUploader(),
        makeRecorder(),
        stubResolver({
          scrape: async () => {
            throw underlying;
          },
        })
      );
      expect(err).toBeInstanceOf(SyncError);
      expect((err as SyncError).phase).toBe('portal');
      expect((err as SyncError).message).toBe('portal timed out');
      expect((err as SyncError).cause).toBe(underlying);
    });

    it('sends the server where a failed run stopped, with the platform, and no page content', async () => {
      const uploader = makeUploader();
      await captureError(
        uploader,
        makeRecorder(),
        stubResolver({
          scrape: async () => {
            throw new Error('portal timed out');
          },
        })
      );
      const params = (uploader.reportRunFailure as jest.Mock).mock.calls[0]?.[0] as {
        error: string;
        context?: Record<string, string>;
      };
      expect(params.error).toBe('portal timed out');
      expect(params.context).toMatchObject({
        stage: 'extract',
        lastPhase: 'extracting',
        provider: 'canvas',
        portalHost: 'school.instructure.com',
        clientType: 'mobile',
        failurePhase: 'portal',
      });
      expect(typeof params.context?.['platform']).toBe('string');
      expect(typeof params.context?.['osVersion']).toBe('string');
    });

    it('should tag transform failures as phase "local" and preserve the cause', async () => {
      const underlying = new Error('bad extract shape');
      const err = await captureError(
        makeUploader(),
        makeRecorder(),
        stubResolver({
          transform: () => {
            throw underlying;
          },
        })
      );
      expect(err).toBeInstanceOf(SyncError);
      expect((err as SyncError).phase).toBe('local');
      expect((err as SyncError).message).toBe('bad extract shape');
      expect((err as SyncError).cause).toBe(underlying);
    });

    it('should tag validation failures as phase "local"', async () => {
      const err = await captureError(
        makeUploader(),
        makeRecorder(),
        stubResolver({
          transform: () => [
            {
              op: 'upsert',
              entity: 'assignment',
              key: {
                provider: 'canvas',
                adapterId: 'com.instructure.canvas',
                externalId: 'bad',
              },
              observedAt: NOW,
              record: {},
            },
          ],
        })
      );
      expect(err).toBeInstanceOf(SyncError);
      expect((err as SyncError).phase).toBe('local');
      expect((err as SyncError).message).toMatch(/validation failed/);
    });

    it('should tag upload failures as phase "upload" and preserve the cause', async () => {
      const underlying = new Error('HTTP 503');
      const uploader: IEnvelopeUploader = {
        uploadEnvelope: jest.fn(async () => {
          throw underlying;
        }),
        reportRunFailure: jest.fn(async () => undefined),
        uploadRunSkeleton: jest.fn(async () => undefined),
      };
      const err = await captureError(uploader, makeRecorder(), stubResolver({}));
      expect(err).toBeInstanceOf(SyncError);
      expect((err as SyncError).phase).toBe('upload');
      expect((err as SyncError).message).toBe('HTTP 503');
      expect((err as SyncError).cause).toBe(underlying);
    });

    it('a sync stopped by the student limit never carries the server’s sales sentence', async () => {
      const serverText = 'Your free plan allows up to 1 student. Upgrade to add more.';
      const refusal = {
        ok: false,
        status: 403,
        json: async () => ({ success: false, error: serverText, code: 'PLAN_LIMIT' }),
      } as unknown as Response;
      const uploader: IEnvelopeUploader = {
        uploadEnvelope: jest.fn(async () => {
          throw await ApiError.fromResponse(refusal, 'Envelope upload');
        }),
        reportRunFailure: jest.fn(async () => undefined),
        uploadRunSkeleton: jest.fn(async () => undefined),
      };
      const recorder = makeRecorder();

      const err = await captureError(uploader, recorder, stubResolver({}));

      // What the sync screens read: the phase, the message and whether it is the limit.
      expect(err).toBeInstanceOf(SyncError);
      expect((err as SyncError).phase).toBe('upload');
      expect((err as SyncError).message).toBe(STUDENT_LIMIT_TEXT);
      expect(isStudentLimitError(err)).toBe(true);
      // What the phone saves in its sync history.
      expect(recorder.completeRun).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ status: 'failed', errorMessage: STUDENT_LIMIT_TEXT })
      );
      // What the parent sees.
      const view = describeSyncFailure({
        phase: (err as SyncError).phase,
        message: (err as SyncError).message,
        provider: config.provider,
        loginFormShowing: false,
        isStudentLimit: isStudentLimitError(err),
      });
      expect(view).toEqual({
        kind: 'student-limit',
        title: STUDENT_LIMIT_TITLE,
        message: STUDENT_LIMIT_TEXT,
        canSignInAgain: false,
      });
      expect(JSON.stringify([view, (err as SyncError).message])).not.toMatch(/upgrade/i);
    });
  });

  it('does not call scraper-assist or Anthropic during a normal sync', async () => {
    const fetchMock = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/ai/scraper-assist') || url.includes('anthropic.com')) {
        throw new Error(`unexpected AI fetch: ${url}`);
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });
    const originalFetch = global.fetch;
    global.fetch = fetchMock as typeof fetch;
    try {
      const recorder = makeRecorder();
      const uploader = makeUploader();
      const driver = new FakePageDriver({ initialUrl: config.baseUrl });
      await runSyncPipeline(driver, config, uploader, 'token', recorder, undefined, {
        resolver: stubResolver({}),
      });
      const urls = fetchMock.mock.calls.map((c) => String(c[0]));
      expect(urls.some((u) => u.includes('scraper-assist'))).toBe(false);
      expect(urls.some((u) => u.includes('anthropic.com'))).toBe(false);
    } finally {
      global.fetch = originalFetch;
    }
  });

  it('passes selectorPatch through to the scrape host', async () => {
    let capturedPatch: Readonly<Record<string, string>> | undefined;
    const resolver: IScraperResolver = {
      async resolve() {
        const module: IScraperModule = {
          metadata: {
            id: 'canvas',
            name: 'Canvas',
            adapterId: 'com.instructure.canvas',
            version: '0.1.0',
            hosts: ['*.instructure.com'],
            entities: ['course'],
            entry: 'builtin:canvas',
            publisher: 'scholaracle',
          },
          scrape: async (host) => {
            capturedPatch = host.selectorPatch;
            return { user: 'Test Student', courses: [], timestamp: NOW };
          },
          transform: () => [courseOp()],
        };
        return { module, canRun: true, checkErrors: [] };
      },
    };
    const recorder = makeRecorder();
    const uploader = makeUploader();
    const driver = new FakePageDriver({ initialUrl: config.baseUrl });
    await runSyncPipeline(driver, config, uploader, 'token', recorder, undefined, {
      resolver,
      selectorPatch: { row: 'FixedRow' },
      appliedSelectorPatchId: 'patch-abc',
    });
    expect(capturedPatch).toEqual({ row: 'FixedRow' });
  });

  it('passes studentNameHint through to the scrape host config', async () => {
    let capturedHint: string | undefined;
    const resolver: IScraperResolver = {
      async resolve() {
        const module: IScraperModule = {
          metadata: {
            id: 'canvas',
            name: 'Canvas',
            adapterId: 'com.instructure.canvas',
            version: '0.1.0',
            hosts: ['*.instructure.com'],
            entities: ['course'],
            entry: 'builtin:canvas',
            publisher: 'scholaracle',
          },
          scrape: async (host) => {
            capturedHint = host.config.studentNameHint;
            return { user: 'Test Student', courses: [], timestamp: NOW };
          },
          transform: () => [courseOp()],
        };
        return { module, canRun: true, checkErrors: [] };
      },
    };
    const recorder = makeRecorder();
    const uploader = makeUploader();
    const driver = new FakePageDriver({ initialUrl: config.baseUrl });
    await runSyncPipeline(
      driver,
      { ...config, studentNameHint: 'Ben Example' },
      uploader,
      'token',
      recorder,
      undefined,
      { resolver }
    );
    expect(capturedHint).toBe('Ben Example');
  });

  it('should resolve addPhase before the next pipeline step runs', async () => {
    const events: string[] = [];
    const recorder: IRunRecorder = {
      startRun: jest.fn(async () => {
        events.push('startRun');
      }),
      addPhase: jest.fn(async (_runId: string, phase: { phase: string }) => {
        await new Promise((resolve) => setTimeout(resolve, 2));
        events.push(`addPhase:${phase.phase}`);
      }),
      completeRun: jest.fn(async (_runId, result) => {
        events.push(`completeRun:${result.status}`);
      }),
    };
    const uploader: IEnvelopeUploader = {
      uploadEnvelope: jest.fn(async () => {
        events.push('uploadEnvelope');
      }),
      reportRunFailure: jest.fn(async () => undefined),
      uploadRunSkeleton: jest.fn(async () => undefined),
    };
    const driver = new FakePageDriver({ initialUrl: config.baseUrl });
    await runSyncPipeline(driver, config, uploader, 'token', recorder, undefined, {
      resolver: stubResolver({}),
    });
    expect(events).toEqual([
      'startRun',
      'addPhase:extracting',
      'addPhase:transforming',
      'addPhase:transforming',
      'addPhase:transforming',
      'addPhase:validating',
      'addPhase:uploading',
      'uploadEnvelope',
      'completeRun:success',
      'addPhase:complete',
    ]);
  });
});
