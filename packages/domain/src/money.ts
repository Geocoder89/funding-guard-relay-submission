import type { Cents, ReasonCode } from './types.js';

export class MoneyError extends Error {
  constructor(readonly code: ReasonCode) {
    super(code);
    this.name = 'MoneyError';
  }
}

export function assertCents(value: unknown): asserts value is Cents {
  if (
    typeof value !== 'number' ||
    !Number.isSafeInteger(value) ||
    value < 0 ||
    Object.is(value, -0)
  ) {
    throw new MoneyError('INVALID_MONEY');
  }
}

export function checkedAdd(left: Cents, right: Cents): Cents {
  assertCents(left);
  assertCents(right);
  if (left > Number.MAX_SAFE_INTEGER - right) throw new MoneyError('MONEY_OVERFLOW');
  return left + right;
}

export function checkedSubtract(left: Cents, right: Cents): Cents {
  assertCents(left);
  assertCents(right);
  if (right > left) throw new MoneyError('NEGATIVE_MONEY_RESULT');
  return left - right;
}

export function checkedSum(amounts: readonly Cents[]): Cents {
  let total = 0;
  // Iteration exposes sparse holes as undefined; reduce would silently skip them.
  for (const amount of amounts) total = checkedAdd(total, amount);
  return total;
}

/** Canonical unsigned decimal text only: no grouping, signs, whitespace or exponent notation. */
export function parseUsdCents(text: string): Cents {
  if (
    typeof text !== 'string' ||
    text.trim() !== text ||
    !/^(0|[1-9]\d*)(?:\.\d{1,2})?$/.test(text)
  ) {
    throw new MoneyError('INVALID_DECIMAL_AMOUNT');
  }
  // Largest safe cent value has 14 whole-dollar digits. Bound BigInt parsing too.
  const [whole = '', fraction = ''] = text.split('.');
  if (whole.length > 14) throw new MoneyError('MONEY_OVERFLOW');
  const exact = BigInt(whole + fraction.padEnd(2, '0'));
  if (exact > BigInt(Number.MAX_SAFE_INTEGER)) throw new MoneyError('MONEY_OVERFLOW');
  return Number(exact);
}

/** Nonnegative difference for gap/surplus formulas. Both operands must already be validated. */
export function positiveDifference(left: Cents, right: Cents): Cents {
  assertCents(left);
  assertCents(right);
  return left > right ? checkedSubtract(left, right) : 0;
}
