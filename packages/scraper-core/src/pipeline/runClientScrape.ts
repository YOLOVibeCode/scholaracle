/**
 * runClientScrape — unified client scrape pipeline.
 *
 * All three clients (mobile, browser extension, CLI) call this function after
 * the platform-specific authentication step. It encapsulates:
 *   1. Module resolution (provider → IScraperModule)
 *   2. Extraction (calls module.scrape via IScraperHost)
 *   3. Transformation (calls module.transform)
 *   4. Optional asset processing (CLI only)
 *   5. Envelope assembly + validation
 *   6. Upload via IIngestUploader
 *   7. Optional run recording
 */

import { randomUUID } from './uuid';
import { SLC_INGEST_SCHEMA_VERSION_V1, type ISlcIngestEnvelopeV1 } from '@scholaracle/contracts';
import { validateEnvelope } from '../validator/validator';
import { resolveCanonicalAdapterId } from '../registry/adapter-aliases';
import { BuiltinScraperResolver } from '../registry/resolvers';
import type { IScraperHost } from '../registry/module';
import { SCRAPER_CORE_PACKAGE_VERSION } from '../version';
import type {
  IClientScrapeHost,
  IClientScrapeConfig,
  ISyncProgress,
  SyncPhase,
  IPhaseRecord,
  SyncFailurePhase,
} from './types';
import { SyncError } from './types';
import { applyEnrichersFailOpen, JoinGapEnricher } from './enrichment';
import { computeRunCoverage } from './computeRunCoverage';
import { narrowStudentExtractForTransform } from './narrowStudentExtract';
import { captureSkeleton } from '../page-fns/captureSkeleton';
import type { ISanitizedPageSkeletonCapture } from '@scholaracle/contracts';

const defaultResolver = new BuiltinScraperResolver();
const defaultJoinGapEnricher = new JoinGapEnricher();

function toSyncError(err: unknown, phase: SyncFailurePhase, fallback: string): SyncError {
  if (err instanceof SyncError) return err;
  const message = err instanceof Error ? err.message : fallback;
  return new SyncError(message, phase, err);
}

function buildScraperHost(
  host: IClientScrapeHost,
  onPhaseProgress: (p: ISyncProgress) => void,
  runId: string
): IScraperHost {
  const mayCapture =
    host.captureSkeletons === true && typeof host.uploader.uploadSkeleton === 'function';
  const captureSkeletonOnFailure = mayCapture
    ? async (step: string): Promise<void> => {
        const payload = (await host.driver.evaluate(captureSkeleton, {
          step,
        })) as ISanitizedPageSkeletonCapture;
        await host.uploader.uploadSkeleton?.(runId, host.config.sourceId, payload);
      }
    : undefined;

  return {
    driver: host.driver,
    config: {
      baseUrl: host.config.baseUrl,
      studentExternalId: host.config.studentExternalId,
      studentNameHint: host.config.studentNameHint,
    },
    progress: (scraperProgress) => {
      onPhaseProgress({
        phase: 'extracting',
        message: scraperProgress.message,
      });
    },
    captureSkeletonOnFailure,
    ...(host.selectorPatch ? { selectorPatch: host.selectorPatch } : {}),
  };
}

function buildEnvelopeMeta(
  host: IClientScrapeHost,
  enrichment?: { source: string; patchCount: number; failed: boolean },
  rawExtract?: Record<string, unknown>
): Readonly<Record<string, string>> {
  const meta: Record<string, string> = {
    clientType: host.clientType,
    coreVersion: host.config.coreVersion ?? SCRAPER_CORE_PACKAGE_VERSION,
    adapterVersion: host.config.adapterVersion,
  };
  if (enrichment) {
    meta['enrichmentSource'] = enrichment.source;
    meta['enrichmentPatchCount'] = String(enrichment.patchCount);
    meta['enrichmentFailed'] = enrichment.failed ? 'true' : 'false';
  }
  if (host.appliedSelectorPatchId) {
    meta['appliedSelectorPatchId'] = host.appliedSelectorPatchId;
  }
  const snap = rawExtract?.['canvasSnapshotMeta'] as Readonly<Record<string, string>> | undefined;
  if (snap && typeof snap === 'object') {
    for (const [k, v] of Object.entries(snap)) {
      if (typeof v === 'string') meta[k] = v;
    }
  }
  return meta;
}

/** The host of a web address, without the URL class (the phone's polyfill is not reliable). */
function hostOfAddress(address: string): string {
  const match = /^[a-z][a-z0-9+.-]*:\/\/([^/?#]+)/i.exec(address);
  return match?.[1] ?? '';
}

/** How many entries each top-level list in the portal's raw extract had, e.g. `courses:8,assignments:0`. */
function rawShape(raw: Record<string, unknown>): string {
  return Object.entries(raw)
    .filter(([, value]) => Array.isArray(value))
    .slice(0, 8)
    .map(([key, value]) => `${key}:${(value as unknown[]).length}`)
    .join(',');
}

export async function runClientScrape(host: IClientScrapeHost): Promise<ISlcIngestEnvelopeV1> {
  const { config: rawConfig, uploader, recorder, assets, onProgress } = host;
  const config: IClientScrapeConfig = {
    ...rawConfig,
    adapterId: resolveCanonicalAdapterId(rawConfig.adapterId),
  };
  const resolver = host.resolver ?? defaultResolver;
  const runId = randomUUID();
  const coreVersion = config.coreVersion ?? SCRAPER_CORE_PACKAGE_VERSION;
  const startedAt = new Date().toISOString();

  const phaseStart = { current: Date.now() };
  let lastPhase: string = 'starting';

  const postServerTrace = (step: {
    readonly name: string;
    readonly startedAt: string;
    readonly ms: number;
    readonly ok: boolean;
    readonly error?: string;
  }): void => {
    if (uploader.postTrace) {
      void uploader.postTrace(runId, step).catch(() => undefined);
    }
  };

  /** What a failure report says about the run: stage, last phase, portal host, and extract shape. */
  const failureContext = (
    stage: string,
    err?: SyncError,
    extra?: Readonly<Record<string, string>>
  ): Readonly<Record<string, string>> => ({
    stage,
    lastPhase,
    provider: config.provider,
    portalHost: hostOfAddress(config.baseUrl),
    clientType: host.clientType,
    coreVersion,
    ...(err !== undefined ? { failurePhase: err.phase } : {}),
    ...extra,
  });

  const emit = async (
    phase: SyncPhase,
    message: string,
    extra?: { opCount?: number; ok?: boolean; error?: string }
  ): Promise<void> => {
    lastPhase = phase;
    const now = Date.now();
    const durationMs = now - phaseStart.current;
    phaseStart.current = now;
    const record: IPhaseRecord = {
      phase,
      message,
      timestamp: new Date(now).toISOString(),
      durationMs,
    };
    if (recorder) {
      await recorder.addPhase(runId, record).catch(() => undefined);
    }
    postServerTrace({
      name: phase,
      startedAt: record.timestamp,
      ms: durationMs,
      ok: extra?.ok ?? true,
      ...(extra?.error ? { error: extra.error } : {}),
    });
    onProgress?.({ phase, message, ...extra });
  };

  const clientMeta = {
    clientType: host.clientType,
    coreVersion,
    adapterVersion: config.adapterVersion,
  };
  const startingStep = {
    name: 'starting',
    startedAt,
    ms: 0,
    ok: true,
  };

  if (uploader.beginRun) {
    await uploader
      .beginRun({
        runId,
        sourceId: config.sourceId,
        clientMeta,
        startingStep,
      })
      .catch(() => undefined);
  } else {
    postServerTrace(startingStep);
  }

  // 0. Register run in local recorder (optional)
  if (recorder) {
    await recorder
      .startRun({
        runId,
        provider: config.provider,
        studentExternalId: config.studentExternalId,
        adapterVersion: config.adapterVersion,
        coreVersion,
      })
      .catch(() => undefined);
  }

  // 1. Resolve module
  const { module } = await resolver.resolve(config.provider).catch((err: unknown) => {
    throw toSyncError(err, 'local', `Unknown provider: ${config.provider}`);
  });

  // 2. Extract (portal step)
  await emit('extracting', 'Extracting data from portal...');

  let raw: Record<string, unknown>;
  try {
    const scraperHost = buildScraperHost(host, (p) => onProgress?.(p), runId);
    raw = await module.scrape(scraperHost);
  } catch (err: unknown) {
    const syncErr = toSyncError(err, 'portal', 'Extract failed');
    if (recorder) {
      await recorder
        .completeRun(runId, { status: 'failed', errorMessage: syncErr.message })
        .catch(() => undefined);
    }
    await uploader
      .reportFailure?.(runId, config.sourceId, syncErr.message, failureContext('extract', syncErr))
      .catch(() => undefined);
    throw syncErr;
  }

  // 3. Transform (local step)
  await emit('transforming', 'Converting data...');

  let transformInput: Record<string, unknown>;
  try {
    transformInput = narrowStudentExtractForTransform(raw, config.studentNameHint);
  } catch (err: unknown) {
    const syncErr = toSyncError(err, 'local', 'Student selection failed');
    if (recorder) {
      await recorder
        .completeRun(runId, { status: 'failed', errorMessage: syncErr.message })
        .catch(() => undefined);
    }
    await uploader
      .reportFailure?.(
        runId,
        config.sourceId,
        syncErr.message,
        failureContext('student-selection', syncErr, { rawShape: rawShape(raw) })
      )
      .catch(() => undefined);
    throw syncErr;
  }

  let ops: ReturnType<typeof module.transform>;
  try {
    const ctx = {
      provider: config.provider,
      adapterId: config.adapterId,
      studentExternalId: config.studentExternalId,
      institutionExternalId: config.institutionExternalId,
    };
    ops = module.transform(transformInput, ctx);
  } catch (err: unknown) {
    const syncErr = toSyncError(err, 'local', 'Transform failed');
    if (recorder) {
      await recorder
        .completeRun(runId, { status: 'failed', errorMessage: syncErr.message })
        .catch(() => undefined);
    }
    await uploader
      .reportFailure?.(
        runId,
        config.sourceId,
        syncErr.message,
        failureContext('transform', syncErr, { rawShape: rawShape(transformInput) })
      )
      .catch(() => undefined);
    throw syncErr;
  }

  await emit('transforming', `Produced ${ops.length} operations`, { opCount: ops.length });

  // 4. Optional asset processing (CLI only)
  if (assets) {
    try {
      ops = await assets.processOps(ops);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      await emit('transforming', `Asset processing failed — continuing: ${msg}`);
    }
  }

  // 4b. Join-gap enricher (always) then optional host enricher — both fail-open
  await emit('transforming', 'Joining subjects, grades, and resources...');
  const enrichers = host.enricher
    ? [defaultJoinGapEnricher, host.enricher]
    : [defaultJoinGapEnricher];
  const enrichment = await applyEnrichersFailOpen({
    enrichers,
    rawExtract: raw,
    ops,
    timeoutMs: host.enricherTimeoutMs,
    onWarning: (message) => {
      void emit('transforming', `Enrichment warning — continuing: ${message}`);
    },
  });
  ops = enrichment.ops;
  const enrichmentSource = host.enricher ? 'join-gap+host' : 'join-gap';

  // 5. Assemble + validate envelope
  await emit('validating', 'Validating envelope...');

  const endedAt = new Date().toISOString();
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const runBase = {
    runId,
    startedAt,
    endedAt,
    provider: config.provider,
    adapterId: config.adapterId,
    adapterVersion: config.adapterVersion,
    mode: 'delta' as const,
    timezone,
    meta: buildEnvelopeMeta(
      host,
      {
        source: enrichmentSource,
        patchCount: enrichment.patchCount,
        failed: enrichment.failed,
      },
      raw
    ),
  };

  const draftEnvelope: ISlcIngestEnvelopeV1 = {
    schemaVersion: SLC_INGEST_SCHEMA_VERSION_V1,
    run: runBase,
    source: {
      sourceId: config.sourceId,
      displayName: `${config.provider} (${host.clientType})`,
      portalBaseUrl: config.baseUrl,
    },
    ops,
  };

  const report = validateEnvelope(draftEnvelope);
  if (!report.passed) {
    const msg = `Envelope validation failed: ${report.errorCount} errors`;
    if (recorder) {
      await recorder
        .completeRun(runId, { status: 'failed', opCount: ops.length, errorMessage: msg })
        .catch(() => undefined);
    }
    await uploader
      .reportFailure?.(
        runId,
        config.sourceId,
        msg,
        failureContext('validation', undefined, {
          opCount: String(ops.length),
          errorCount: String(report.errorCount),
        })
      )
      .catch(() => undefined);
    throw new SyncError(msg, 'local');
  }

  if (ops.length === 0) {
    const msg = 'ZERO_ROWS';
    if (recorder) {
      await recorder
        .completeRun(runId, { status: 'failed', opCount: 0, errorMessage: msg })
        .catch(() => undefined);
    }
    await uploader
      .reportFailure?.(
        runId,
        config.sourceId,
        msg,
        failureContext('zero-rows', undefined, { opCount: '0', rawShape: rawShape(transformInput) })
      )
      .catch(() => undefined);
    throw new SyncError(msg, 'local');
  }

  const validationWarnings = report.checks
    .filter((c) => c.severity === 'warning')
    .map((c) => c.message);
  const coverage = computeRunCoverage(ops);

  const envelope: ISlcIngestEnvelopeV1 = {
    ...draftEnvelope,
    run: {
      ...runBase,
      coverage,
      warnings: validationWarnings,
    },
  };

  // 6. Upload
  await emit('uploading', 'Uploading to Scholarmancy...');

  try {
    await uploader.upload(envelope);
  } catch (err: unknown) {
    const syncErr = toSyncError(err, 'upload', 'Upload failed');
    if (recorder) {
      await recorder
        .completeRun(runId, {
          status: 'failed',
          opCount: ops.length,
          errorMessage: syncErr.message,
        })
        .catch(() => undefined);
    }
    throw syncErr;
  }

  // 7. Record success
  if (recorder) {
    await recorder
      .completeRun(runId, {
        status: 'success',
        opCount: ops.length,
        coverage,
        warnings: validationWarnings,
      })
      .catch(() => undefined);
  }
  await emit('complete', `Sync complete — ${ops.length} ops`, { opCount: ops.length });

  return envelope;
}

/** Build IClientScrapeConfig from any scraper-config-like object. */
export function buildClientScrapeConfig(
  params: Pick<
    IClientScrapeConfig,
    | 'provider'
    | 'adapterId'
    | 'adapterVersion'
    | 'baseUrl'
    | 'sourceId'
    | 'studentExternalId'
    | 'institutionExternalId'
  > &
    Partial<Pick<IClientScrapeConfig, 'studentNameHint' | 'coreVersion'>>
): IClientScrapeConfig {
  return {
    ...params,
    adapterId: resolveCanonicalAdapterId(params.adapterId),
    coreVersion: params.coreVersion ?? SCRAPER_CORE_PACKAGE_VERSION,
  };
}
