import { SCRAPER_CORE_PACKAGE_VERSION } from '@scholaracle/scraper-core';
import { apiClient } from '../api/client';
import { runLedger } from '../ledger/RunLedger';
import { formatSignInFailureMessage, type SignInFailureCode } from './signInFailureCodes';

export async function reportPortalSignInFailure(params: {
  readonly runId: string;
  readonly sourceId: string;
  readonly provider: string;
  readonly studentExternalId: string;
  readonly adapterVersion: string;
  readonly code: SignInFailureCode;
  readonly detail: string;
}): Promise<void> {
  const message = formatSignInFailureMessage(params.code, params.detail);
  await runLedger.startRun({
    runId: params.runId,
    provider: params.provider,
    studentExternalId: params.studentExternalId,
    adapterVersion: params.adapterVersion,
    coreVersion: SCRAPER_CORE_PACKAGE_VERSION,
  });
  await runLedger.addPhase(params.runId, {
    phase: 'sign-in',
    message,
    timestamp: new Date().toISOString(),
  });
  await runLedger.completeRun(params.runId, {
    status: 'failed',
    errorMessage: message,
  });
  try {
    const connectorToken = await apiClient.getOrMintConnectorToken();
    await apiClient.reportRunFailure({
      runId: params.runId,
      sourceId: params.sourceId,
      connectorToken,
      error: message,
      clientMeta: { clientType: 'mobile', phase: 'sign-in' },
    });
  } catch {
    // Best-effort reporting; local ledger still has the failure.
  }
}

export function newSignInRunId(): string {
  return `signin-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}
