import { describe, expect, test } from 'vitest';
import fc from 'fast-check';
import {
  assertCents,
  checkedAdd,
  checkedSubtract,
  checkedSum,
  parseUsdCents,
} from '../src/index.js';

describe('exact nonnegative USD cents', () => {
  test.each([
    ['0', 0],
    ['0.01', 1],
    ['0.1', 10],
    ['1.10', 110],
    ['1234.56', 123456],
    ['90071992547409.91', Number.MAX_SAFE_INTEGER],
  ])('parses %s exactly', (input, expected) => expect(parseUsdCents(input)).toBe(expected));

  test.each([
    '',
    ' ',
    ' 1',
    '1 ',
    '-1',
    '-0',
    '+1',
    '01.00',
    '.50',
    '1.',
    '1.001',
    '1e3',
    '$1',
    '1,000',
    'NaN',
    'Infinity',
    '1\n',
    '1.00\r',
    '1\u2028',
  ])('rejects noncanonical/invalid decimal %s', (input) => {
    expect(() => parseUsdCents(input)).toThrow('INVALID_DECIMAL_AMOUNT');
  });

  test.each(['90071992547409.92', '999999999999999999999999999999999999999'])(
    'rejects overflow %s',
    (input) => expect(() => parseUsdCents(input)).toThrow('MONEY_OVERFLOW'),
  );
  test.each([-1, -0, 1.1, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, '100', null, undefined])(
    'rejects invalid cents %s',
    (input) => expect(() => assertCents(input)).toThrow('INVALID_MONEY'),
  );

  test('checks individual and aggregate arithmetic at the safe integer boundary', () => {
    expect(checkedAdd(Number.MAX_SAFE_INTEGER - 1, 1)).toBe(Number.MAX_SAFE_INTEGER);
    expect(checkedSubtract(Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER)).toBe(0);
    expect(checkedSum([])).toBe(0);
    expect(() => checkedAdd(Number.MAX_SAFE_INTEGER, 1)).toThrow('MONEY_OVERFLOW');
    expect(() => checkedSum([Number.MAX_SAFE_INTEGER - 1, 1, 1])).toThrow('MONEY_OVERFLOW');
    expect(() => checkedSubtract(1, 2)).toThrow('NEGATIVE_MONEY_RESULT');
    expect(() => checkedAdd(1, -1)).toThrow('INVALID_MONEY');
    expect(() => checkedSubtract(1.5, 1)).toThrow('INVALID_MONEY');
  });

  test('rejects missing monetary values in sparse arrays rather than ignoring them', () => {
    expect(() => checkedSum(new Array<number>(1))).toThrow('INVALID_MONEY');
  });

  test('property: decimal parsing round-trips exact cents across the whole safe range', () => {
    fc.assert(
      fc.property(fc.bigInt({ min: 0n, max: BigInt(Number.MAX_SAFE_INTEGER) }), (amount) => {
        const decimal = `${amount / 100n}.${String(amount % 100n).padStart(2, '0')}`;
        expect(parseUsdCents(decimal)).toBe(Number(amount));
      }),
      { numRuns: 1000, seed: 1101 },
    );
  });

  test('property: checked addition agrees with a BigInt oracle or rejects overflow', () => {
    const cents = fc.integer({ min: 0, max: Number.MAX_SAFE_INTEGER });
    fc.assert(
      fc.property(cents, cents, (a, b) => {
        const exact = BigInt(a) + BigInt(b);
        if (exact > BigInt(Number.MAX_SAFE_INTEGER))
          expect(() => checkedAdd(a, b)).toThrow('MONEY_OVERFLOW');
        else {
          expect(checkedAdd(a, b)).toBe(Number(exact));
          expect(checkedSubtract(checkedAdd(a, b), b)).toBe(a);
        }
      }),
      { numRuns: 1000, seed: 1102 },
    );
  });
});
