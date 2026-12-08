import type { ISlcIngestRunStats, ISlcIngestRunStep } from '@scholaracle/contracts';

export function parseIngestRunStep(raw: unknown): ISlcIngestRunStep | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const name = o['name'];
  const startedAt = o['startedAt'];
  const ms = o['ms'];
  const ok = o['ok'];
  if (typeof name !== 'string' || name.trim().length === 0) return null;
  if (typeof startedAt !== 'string' || startedAt.trim().length === 0) return null;
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return null;
  if (typeof ok !== 'boolean') return null;
  const error = o['error'];
  return {
    name: name.trim(),
    startedAt,
    ms,
    ok,
    ...(typeof error === 'string' && error.length > 0 ? { error } : {}),
  };
}

export function parseIngestRunStats(raw: unknown): ISlcIngestRunStats | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

const CONTEXT_KEY = /^[A-Za-z][A-Za-z0-9]{0,31}$/;
const MAX_CONTEXT_KEYS = 16;
const MAX_CONTEXT_VALUE = 160;
const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const LONG_DIGITS = /\d{7,}/g;

/**
 * What a client says it knew when a run failed. Small and plain: up to 16 short text values under
 * simple names. A web address loses its query and fragment, and an email address or a long run of
 * digits is blanked, so a page's details never travel in here. Anything else is dropped.
 */
export function parseFailureContext(raw: unknown): Readonly<Record<string, string>> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (Object.keys(out).length >= MAX_CONTEXT_KEYS) break;
    if (!CONTEXT_KEY.test(key)) continue;
    if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean')
      continue;
    const text = String(value)
      .replace(/([^\s?#]*)[?#]\S*/g, '$1')
      .replace(EMAIL, '<email>')
      .replace(LONG_DIGITS, '<digits>')
      .slice(0, MAX_CONTEXT_VALUE);
    if (text.length > 0) out[key] = text;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}
