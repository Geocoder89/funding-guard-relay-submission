import type { ErrorResponse, PortfolioResponse } from '@funding-guard/contracts';
import { expireWorkspaceSession, requestSession } from './workspace-session';
import { isPortfolioResponse } from './portfolio-response';

export class ApiError extends Error {
  constructor(
    readonly code: string,
    readonly status: number | null = null,
    readonly correlationId: string | null = null,
  ) {
    super(code);
    this.name = 'ApiError';
  }
}
const safeCode = (v: unknown): v is string =>
  typeof v === 'string' && /^[A-Z][A-Z0-9_]{0,99}$/.test(v);
const safeCorrelation = (v: unknown): v is string =>
  typeof v === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(v);
function errorBody(value: unknown): value is ErrorResponse {
  if (!value || typeof value !== 'object' || !('error' in value)) return false;
  const error = value.error;
  return (
    !!error &&
    typeof error === 'object' &&
    'code' in error &&
    safeCode(error.code) &&
    'correlationId' in error &&
    safeCorrelation(error.correlationId)
  );
}
export async function apiRequest<T>(
  path: string,
  validate: (value: unknown) => value is T,
  signal: AbortSignal,
  init: RequestInit = {},
  request: typeof fetch = fetch,
  onSuccess?: (headers: Headers) => void,
): Promise<T> {
  const session = requestSession(path);
  const requestSignal = session ? AbortSignal.any([signal, session.controller.signal]) : signal;
  const headers = new Headers(init.headers);
  if (!headers.has('Accept')) headers.set('Accept', 'application/json');
  if (session) {
    headers.set('X-Workspace-Context', session.identity.context);
    if (init.method && !['GET', 'HEAD'].includes(init.method))
      headers.set('X-CSRF-Token', session.identity.csrf);
  }
  const ensureCurrent = () => {
    if (requestSignal.aborted) throw new ApiError('REQUEST_CANCELLED');
  };
  ensureCurrent();
  let response: Response;
  try {
    response = await request(path, {
      ...init,
      signal: requestSignal,
      headers: session ? headers : { Accept: 'application/json', ...init.headers },
      cache: 'no-store',
      credentials: 'same-origin',
    });
  } catch {
    ensureCurrent();
    throw new ApiError('NETWORK_ERROR');
  }
  const header = response.headers.get('X-Correlation-Id');
  const correlation = safeCorrelation(header) ? header : null;
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    ensureCurrent();
    throw new ApiError(
      response.ok ? 'INVALID_RESPONSE' : 'HTTP_ERROR',
      response.status,
      correlation,
    );
  }
  ensureCurrent();
  if (!response.ok) {
    if (
      session &&
      errorBody(body) &&
      ((response.status === 401 && body.error.code === 'AUTH_REQUIRED') ||
        (response.status === 409 && body.error.code === 'SESSION_CHANGED'))
    )
      expireWorkspaceSession(session);
    if (errorBody(body))
      throw new ApiError(body.error.code, response.status, body.error.correlationId);
    throw new ApiError('HTTP_ERROR', response.status, correlation);
  }
  if (!validate(body)) throw new ApiError('INVALID_RESPONSE', response.status, correlation);
  onSuccess?.(response.headers);
  return body;
}

export function fetchPortfolio(
  signal: AbortSignal,
  request: typeof fetch = fetch,
): Promise<PortfolioResponse> {
  return apiRequest('/api/portfolio', isPortfolioResponse, signal, {}, request);
}
