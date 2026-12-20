import { expect, test } from 'vitest';
import { databaseDate, dateOnly, safeInteger } from '../src/persistence/conversions.js';

test.each([0n, 1n, BigInt(Number.MAX_SAFE_INTEGER)])('safe bigint round-trip %s', (value) => {
  expect(BigInt(safeInteger(value))).toBe(value);
});
test.each([-1n, BigInt(Number.MAX_SAFE_INTEGER) + 1n, 9223372036854775807n])(
  'rejects unsafe bigint %s',
  (value) => {
    expect(() => safeInteger(value)).toThrow('UNSAFE_INTEGER');
  },
);
test.each(['2026-11-26', '2026-12-25', '2024-02-29', '0001-01-01'])(
  'date-only UTC round-trip %s',
  (value) => {
    expect(dateOnly(databaseDate(value))).toBe(value);
  },
);
test.each(['2026-02-30', '2026-11-26T00:00:00Z', '2026-11-26\n'])(
  'rejects malformed database date %s',
  (value) => {
    expect(() => databaseDate(value)).toThrow('INVALID_DATE');
  },
);
test('rejects invalid or non-midnight Date objects instead of silently truncating', () => {
  expect(() => dateOnly(new Date(NaN))).toThrow('INVALID_DATE');
  expect(() => dateOnly(new Date('2026-11-26T23:00:00Z'))).toThrow('INVALID_DATE');
});
