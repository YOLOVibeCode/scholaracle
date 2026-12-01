export type CanvasSessionTokenRefusal = 'wrong-address' | 'rejected' | 'bad-response';

export interface ICanvasSessionTokenInput {
  readonly token: string;
  readonly expectedOrigin: string;
}

export interface ICanvasSessionTokenResult {
  readonly done: 'ok' | 'refused';
  readonly sessionUrl?: string;
  readonly refusal?: CanvasSessionTokenRefusal;
}

/**
 * Ask Canvas for a one-time session URL using a personal access token.
 * Runs inside the portal page so the request stays on that origin.
 */
export async function startCanvasSessionFromToken(
  input: ICanvasSessionTokenInput
): Promise<ICanvasSessionTokenResult> {
  function pageOrigin(): string {
    if (!window.location) return '';
    return `${window.location.protocol}//${window.location.host}`;
  }
  function refuse(refusal: CanvasSessionTokenRefusal): ICanvasSessionTokenResult {
    return { done: 'refused', refusal };
  }
  if (pageOrigin() !== input.expectedOrigin) return refuse('wrong-address');
  const res = await fetch('/login/session_token', {
    headers: { Authorization: `Bearer ${input.token}` },
  });
  if (res.status === 401 || res.status === 403) return refuse('rejected');
  if (!res.ok) return refuse('bad-response');
  let json: unknown;
  try {
    json = await res.json();
  } catch {
    return refuse('bad-response');
  }
  const url =
    json && typeof json === 'object' ? (json as { session_url?: unknown }).session_url : undefined;
  if (typeof url !== 'string' || url.length === 0) return refuse('bad-response');
  try {
    const parsed = new URL(url, input.expectedOrigin);
    if (parsed.origin !== input.expectedOrigin) return refuse('wrong-address');
    return { done: 'ok', sessionUrl: parsed.href };
  } catch {
    return refuse('bad-response');
  }
}
