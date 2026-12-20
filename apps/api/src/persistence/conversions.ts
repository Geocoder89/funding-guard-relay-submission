import { isCalendarDate } from '@funding-guard/domain';

export class PersistenceDataError extends Error {
  constructor(
    readonly code:
      | 'BUSINESS_NOT_FOUND'
      | 'UNSAFE_INTEGER'
      | 'INVALID_DATE'
      | 'INVALID_SNAPSHOT'
      | 'SEED_CONFLICT',
  ) {
    super(code);
    this.name = 'PersistenceDataError';
  }
}

export function safeInteger(value: bigint): number {
  if (value < 0n || value > BigInt(Number.MAX_SAFE_INTEGER))
    throw new PersistenceDataError('UNSAFE_INTEGER');
  return Number(value);
}

export function dateOnly(value: Date): string {
  if (!Number.isFinite(value.getTime())) throw new PersistenceDataError('INVALID_DATE');
  const iso = value.toISOString();
  const day = iso.slice(0, 10);
  if (!isCalendarDate(day) || iso !== `${day}T00:00:00.000Z`)
    throw new PersistenceDataError('INVALID_DATE');
  return day;
}

export function databaseDate(value: string): Date {
  if (!isCalendarDate(value)) throw new PersistenceDataError('INVALID_DATE');
  return new Date(`${value}T00:00:00.000Z`);
}
