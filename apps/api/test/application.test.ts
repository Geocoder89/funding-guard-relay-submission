import { expect, test, vi } from 'vitest';
import {
  evaluationRequestSchema,
  evidenceRequestSchema,
  reviewRequestSchema,
  selectionRequestSchema,
  historyQuerySchema,
} from '@funding-guard/contracts';
import { canonicalTransfers, planId, selectionHash } from '../src/application/decisions.js';
import { retryTransaction } from '../src/application/transaction.js';
import { ApplicationError, publicError } from '../src/application/errors.js';
const selection = {
  planId: 'abc',
  expectedSnapshotVersion: 1,
  acknowledgements: { residualPortfolioGaps: false },
};

test('canonical selection hash ignores property order and includes all semantic fields', () => {
  const hash = selectionHash('d1', selection);
  expect(
    selectionHash('d1', {
      acknowledgements: { residualPortfolioGaps: false },
      expectedSnapshotVersion: 1,
      planId: 'abc',
    }),
  ).toBe(hash);
  for (const [id, body] of [
    ['d2', selection],
    ['d1', { ...selection, planId: 'other' }],
    ['d1', { ...selection, expectedSnapshotVersion: 2 }],
    ['d1', { ...selection, acknowledgements: { residualPortfolioGaps: true } }],
  ] as const)
    expect(selectionHash(id, body)).not.toBe(hash);
});
test('plan identifiers merge equivalent transfers without changing original diagnostic input', () => {
  const split = [
    { sourceAccountId: 'A', destinationAccountId: 'B', amountCents: 100 },
    { sourceAccountId: 'A', destinationAccountId: 'B', amountCents: 200 },
  ];
  expect(planId(split)).toBe(planId([{ ...split[0]!, amountCents: 300 }]));
  expect(split).toHaveLength(2);
  expect(() =>
    canonicalTransfers([{ ...split[0]!, amountCents: Number.MAX_SAFE_INTEGER }, split[1]!]),
  ).toThrow();
});
test.each(['40001', '40P01', 'P2034'])(
  'retries whole transaction only for transient code %s',
  async (code) => {
    const run = vi.fn().mockRejectedValueOnce({ code }).mockResolvedValue('ok');
    expect(await retryTransaction(run)).toBe('ok');
    expect(run).toHaveBeenCalledTimes(2);
  },
);
test('raw Prisma SQLSTATE is recognized and retries are bounded', async () => {
  const run = vi.fn().mockRejectedValue({ code: 'P2010', meta: { code: '40001' } });
  await expect(retryTransaction(run)).rejects.toMatchObject({
    status: 503,
    code: 'TRANSACTION_RETRY_EXHAUSTED',
  });
  expect(run).toHaveBeenCalledTimes(3);
});
test.each([
  new ApplicationError(409, 'STALE_SNAPSHOT'),
  new ApplicationError(422, 'PLAN_UNSELECTABLE'),
  { code: '23505' },
  new Error('unexpected'),
])('does not retry semantic or unknown failures %#', async (error) => {
  const run = vi.fn().mockRejectedValue(error);
  await expect(retryTransaction(run)).rejects.toBe(error);
  expect(run).toHaveBeenCalledTimes(1);
});
test('database errors are bounded public responses without raw details', () => {
  expect(publicError({ code: 'P1001', message: 'secret url' })).toMatchObject({
    status: 503,
    code: 'DATABASE_UNAVAILABLE',
  });
  expect(publicError(new Error('source text'))).toMatchObject({
    status: 500,
    code: 'INTERNAL_ERROR',
  });
});
test.each([
  { ...selection, transfers: [] },
  { ...selection, businessId: 'other' },
  { ...selection, expectedSnapshotVersion: 1.5 },
  { ...selection, acknowledgements: { residualPortfolioGaps: false, override: true } },
])('selection transport rejects prohibited fields and invalid version %#', (input) => {
  expect(selectionRequestSchema.safeParse(input).success).toBe(false);
});
test.each([NaN, Infinity, -1, 0, 1.1, Number.MAX_SAFE_INTEGER + 1])(
  'transfer boundary rejects invalid cents %s',
  (amountCents) => {
    expect(
      evaluationRequestSchema.safeParse({
        transfers: [{ sourceAccountId: 'A', destinationAccountId: 'B', amountCents }],
        alternativeDestinationAccountId: 'B',
      }).success,
    ).toBe(false);
  },
);
test('history is bounded and cursor components are paired', () => {
  expect(historyQuerySchema.parse({}).limit).toBe(20);
  expect(historyQuerySchema.safeParse({ limit: 51 }).success).toBe(false);
  expect(historyQuerySchema.safeParse({ beforeId: 'x' }).success).toBe(false);
});
test('confirmation cannot substitute invoice total or unknown currency/date', () => {
  for (const correction of [
    { amountMeaning: 'INVOICE_TOTAL', currency: 'USD', dueDate: '2026-12-01' },
    { amountMeaning: 'OUTSTANDING_BALANCE', currency: 'CAD', dueDate: '2026-12-01' },
    { amountMeaning: 'OUTSTANDING_BALANCE', currency: 'USD', dueDate: null },
    { amountMeaning: 'OUTSTANDING_BALANCE', currency: 'USD', dueDate: '2026-02-30' },
  ])
    expect(
      reviewRequestSchema.safeParse({
        action: 'CONFIRM',
        expectedSnapshotVersion: 2,
        expectedRevisionId: 'rev',
        reason: 'Verified',
        correction: { obligationId: 'bill-a', outstandingAmountCents: 100, ...correction },
      }).success,
    ).toBe(false);
});
test('evidence source and excerpt are bounded and cannot accept materiality/status overrides', () => {
  const input = {
    expectedSnapshotVersion: 1,
    sourceType: 'MANUAL_NOTE',
    sourceReference: 'synthetic',
    originalText: 'test',
    observedAt: '2026-11-26T12:00:00Z',
    observation: {
      candidateObligationId: null,
      comparedRevisionId: null,
      amountCents: null,
      amountMeaning: 'UNKNOWN',
      currency: null,
      dueDate: null,
      excerpt: null,
      ambiguities: [],
    },
  };
  expect(evidenceRequestSchema.safeParse(input).success).toBe(true);
  for (const extra of [
    { material: false },
    { status: 'CONFIRMED' },
    { businessId: 'other' },
    { originalText: 'x'.repeat(32001) },
    { observation: { ...input.observation, excerpt: 'missing' } },
  ])
    expect(evidenceRequestSchema.safeParse({ ...input, ...extra }).success).toBe(false);
});
