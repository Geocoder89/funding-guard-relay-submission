import { PersistenceDataError } from '../persistence/conversions.js';
export class ApplicationError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
    this.name = 'ApplicationError';
  }
}
export function fail(status: number, code: string): never {
  throw new ApplicationError(status, code);
}
/** Only inspected database codes; no string matching on raw sensitive messages. */
export function databaseCode(error: unknown): string | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const e = error as {
    code?: unknown;
    cause?: unknown;
    meta?: { code?: unknown; driverAdapterError?: unknown };
  };
  if (e.code === 'P2010' && typeof e.meta?.code === 'string') return e.meta.code;
  if (typeof e.code === 'string' && (e.code.startsWith('P') || /^[0-9A-Z]{5}$/.test(e.code)))
    return e.code;
  if (typeof e.meta?.code === 'string') return e.meta.code;
  return databaseCode(e.cause) ?? databaseCode(e.meta?.driverAdapterError);
}
export function publicError(error: unknown): ApplicationError {
  if (error instanceof ApplicationError) return error;
  if (error instanceof PersistenceDataError && error.code === 'BUSINESS_NOT_FOUND')
    return new ApplicationError(404, 'BUSINESS_NOT_FOUND');
  if (
    [
      'P1000',
      'P1001',
      'P1002',
      'P1008',
      'P1017',
      'P2024',
      'P2028',
      'P2037',
      'P2034',
      '40001',
      '40P01',
      '08006',
      '57P01',
      '53300',
    ].includes(databaseCode(error) ?? '')
  )
    return new ApplicationError(503, 'DATABASE_UNAVAILABLE');
  return new ApplicationError(500, 'INTERNAL_ERROR');
}
