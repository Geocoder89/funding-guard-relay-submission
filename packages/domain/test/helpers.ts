import fixture from '../../../fixtures/portfolios/main.json' with { type: 'json' };
import { evaluateSnapshot, evaluateTransfers } from '../src/index.js';
import type { FinancialSnapshot, TransferProposal } from '../src/index.js';

type Mutable<T> = { -readonly [K in keyof T]: Mutable<T[K]> };

// JSON literal types widen to string; the fixture itself is validated in the main scenario tests.
export function mainSnapshot(): Mutable<FinancialSnapshot> {
  return structuredClone(fixture) as Mutable<FinancialSnapshot>;
}

export function must<T>(item: T | undefined): T {
  if (item === undefined) throw new Error('Test fixture item not found');
  return item;
}

export function funding(input: unknown) {
  const result = evaluateSnapshot(input);
  if (!result.valid) throw new Error(JSON.stringify(result.issues));
  return result;
}

export function evaluate(input: unknown, proposal: TransferProposal = transfer()) {
  const result = evaluateTransfers(input, proposal);
  if (!result.valid) throw new Error(JSON.stringify(result.issues));
  return result;
}

export function transfer(
  amountCents = 400_000,
  sourceAccountId = 'A',
  destinationAccountId = 'B',
): TransferProposal {
  return { transfers: [{ sourceAccountId, destinationAccountId, amountCents }] };
}

export function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}
