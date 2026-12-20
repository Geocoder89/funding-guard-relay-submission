import { afterEach, expect, test, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { SelectionResponse, DecisionDetail } from '@funding-guard/contracts';
import { decisionFixture, mainRequest } from './decision.fixture';
import { portfolioFixture } from './portfolio.fixture';
import { parseUsd, proposal } from '../src/decisions/proposal';
import {
  isSavedDecision,
  isDecisionDetail,
  storedPlan,
  sameTransfers,
} from '../src/api/decision-response';
import { createDecisionStore, selectable } from '../src/decisions/store';
import { Assessment } from '../src/decisions/Assessment';
import { ApiError } from '../src/api/client';
import { evaluateDecision, fetchDecision, selectDecision } from '../src/api/decisions';
afterEach(() => vi.useRealTimers());
const memory = () => {
  const values = new Map<string, string>();
  return {
    getItem: (k: string) => values.get(k) ?? null,
    setItem: (k: string, v: string) => {
      values.set(k, v);
    },
    removeItem: (k: string) => {
      values.delete(k);
    },
  };
};
function setup() {
  const decision = decisionFixture();
  const response: SelectionResponse = {
    id: 'selection',
    decisionId: decision.id,
    planId: decision.results.plans[0]!.id,
    selectedAt: '2026-11-30T12:00:00Z',
    acknowledgements: { residualPortfolioGaps: false },
    simulated: true,
  };
  const detail: DecisionDetail = {
    decision,
    selection: null,
    current: { snapshotVersion: 1, stale: false },
  };
  const api = {
    evaluate: vi.fn<typeof evaluateDecision>(async () => decision),
    detail: vi.fn<typeof fetchDecision>(async () => detail),
    select: vi.fn<typeof selectDecision>(async () => response),
  };
  const storage = memory();
  const key = vi.fn(() => 'fixed-key');
  return {
    decision,
    response,
    detail,
    api,
    storage,
    key,
    store: createDecisionStore(storage, api, key),
  };
}
function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((r, j) => {
    resolve = r;
    reject = j;
  });
  return { promise, resolve, reject };
}
test.each([
  ['0.01', 1],
  ['1', 100],
  ['1.2', 120],
  ['90071992547409.91', Number.MAX_SAFE_INTEGER],
])('exact USD %s', (input, cents) => expect(parseUsd(input as string)).toBe(cents));
test.each([
  '',
  '0',
  '-1',
  '1.001',
  '1e3',
  '1,000',
  ' 1',
  '01',
  '1.',
  'NaN',
  'Infinity',
  '90071992547409.92',
])('reject malformed/unsafe amount %s', (v) => expect(() => parseUsd(v)).toThrow());
test('proposal supports alternatives only and never filters prohibited or same-account instructions', () => {
  expect(proposal([], 'B', ['A', 'B']).transfers).toEqual([]);
  expect(
    proposal([{ sourceAccountId: 'A', destinationAccountId: 'A', amount: '1' }], '', ['A'])
      .transfers,
  ).toHaveLength(1);
  expect(() => proposal([], '', ['A'])).toThrow();
  expect(() =>
    proposal([{ sourceAccountId: '', destinationAccountId: 'A', amount: '1' }], '', ['A']),
  ).toThrow();
  expect(() =>
    proposal(
      Array.from({ length: 51 }, () => ({
        sourceAccountId: 'A',
        destinationAccountId: 'B',
        amount: '1',
      })),
      'B',
      ['A', 'B'],
    ),
  ).toThrow();
});
test('server-issued identity supports shared roles, reordered rows and duplicate endpoints without local hashes', () => {
  const d = decisionFixture();
  expect(isSavedDecision(d)).toBe(true);
  expect(d.results.plans[0]?.roles).toEqual(['ORIGINAL', 'ALTERNATIVE']);
  expect(storedPlan(d, mainRequest.transfers, 'ALTERNATIVE')?.id).toBe('server-plan-0');
  expect(
    sameTransfers(
      [
        { sourceAccountId: 'A', destinationAccountId: 'B', amountCents: 200000 },
        ...[{ sourceAccountId: 'A', destinationAccountId: 'B', amountCents: 200000 }],
      ],
      mainRequest.transfers,
    ),
  ).toBe(true);
});
test.each(['version', 'plan', 'duplicate', 'candidate', 'exposure', 'null', 'identity'])(
  'reject inconsistent response %s',
  (kind) => {
    const d = structuredClone(decisionFixture());
    if (kind === 'version') d.snapshotVersion++;
    if (kind === 'plan')
      d.results.plans[0]!.transfers = [
        { sourceAccountId: 'C', destinationAccountId: 'B', amountCents: 1 },
      ];
    if (kind === 'duplicate') d.results.plans.push({ ...d.results.plans[0]!, id: 'other' });
    if (kind === 'candidate' && d.results.alternatives?.valid)
      (d.results.alternatives.candidates[0]!.evaluation as { snapshotVersion: number })
        .snapshotVersion++;
    if (kind === 'exposure' && d.results.original.valid)
      (
        d.results.original.baselineExposure.receipts as { receiptIds: readonly string[] }
      ).receiptIds = ['unknown'];
    if (kind === 'null' && d.results.original.valid)
      (d.results.original as { postTransfer: unknown }).postTransfer = null;
    if (kind === 'identity') d.inputs.snapshot = { ...d.inputs.snapshot, version: 2 };
    expect(isSavedDecision(d)).toBe(false);
  },
);
test('detail validates selection identity and stale flag', () => {
  const { detail } = setup();
  expect(isDecisionDetail(detail)).toBe(true);
  expect(isDecisionDetail({ ...detail, current: { snapshotVersion: 2, stale: false } })).toBe(
    false,
  );
});
test('prohibited movement renders no fabricated post-transfer positions', () => {
  const d = decisionFixture(undefined, {
    ...mainRequest,
    transfers: [{ sourceAccountId: 'A', destinationAccountId: 'B', amountCents: 99999999 }],
  });
  expect(isSavedDecision(d)).toBe(true);
  const html = renderToStaticMarkup(
    createElement(Assessment, { decision: d, evaluation: d.results.original }),
  );
  expect(html).toContain('PROHIBITED');
  expect(html).toContain('No post-transfer positions');
  expect(selectable(d.results.original)).toBe(false);
});
test('pending evidence is diagnostic but never selectable', () => {
  const s = portfolioFixture().snapshot;
  const d = decisionFixture({
    ...s,
    evidence: [
      {
        id: 'pending',
        businessId: s.businessId,
        status: 'PENDING_REVIEW',
        material: true,
        matchedObligationId: 'bill-a',
      },
    ],
  });
  expect(isSavedDecision(d)).toBe(true);
  expect(selectable(d.results.original)).toBe(false);
  expect(
    renderToStaticMarkup(
      createElement(Assessment, { decision: d, evaluation: d.results.original }),
    ),
  ).toContain('UNRESOLVED_MATERIAL_EVIDENCE');
});
test('revised obligation exposes receipt and safe alternative uses both donors', () => {
  const s = portfolioFixture().snapshot;
  const d = decisionFixture({
    ...s,
    obligations: s.obligations.map((o) =>
      o.id === 'bill-a' ? { ...o, outstandingAmountCents: 1000000 } : o,
    ),
  });
  expect(isSavedDecision(d)).toBe(true);
  expect(d.results.original).toMatchObject({
    postTransferExposure: { receipts: { totalAmountCents: 1500000 } },
  });
  expect(d.results.alternatives).toMatchObject({
    candidates: [
      {
        transfers: [
          { sourceAccountId: 'A', amountCents: 200000 },
          { sourceAccountId: 'C', amountCents: 200000 },
        ],
      },
    ],
  });
});
test('empty original and no funding needed never fabricate stored plans', () => {
  const d = decisionFixture(undefined, { transfers: [], alternativeDestinationAccountId: 'A' });
  expect(isSavedDecision(d)).toBe(true);
  expect(d.results.plans).toEqual([]);
  expect(d.results.alternatives).toMatchObject({ status: 'NO_FUNDING_NEEDED' });
});
test('edits invalidate evaluation and late response after cancel cannot restore it', async () => {
  const s = setup(),
    pending = deferred<ReturnType<typeof decisionFixture>>();
  s.api.evaluate.mockReturnValueOnce(pending.promise);
  const action = s.store.evaluate(mainRequest);
  s.store.edit();
  pending.resolve(s.decision);
  await action;
  expect(s.store.getSnapshot().decision).toBeNull();
  await s.store.evaluate(mainRequest);
  expect(s.store.getSnapshot().decision).not.toBeNull();
  s.store.edit();
  expect(s.store.getSnapshot().decision).toBeNull();
});
test('duplicate clicks select only once, preserve saved version, and do not mutate balances', async () => {
  const s = setup();
  await s.store.evaluate(mainRequest);
  const snapshot = structuredClone(s.decision.inputs.snapshot);
  await Promise.all([
    s.store.select('server-plan-0', false),
    s.store.select('server-plan-0', false),
  ]);
  expect(s.api.select).toHaveBeenCalledTimes(1);
  expect(s.api.select.mock.calls[0]?.slice(0, 3)).toMatchObject([
    s.decision.id,
    {
      planId: 'server-plan-0',
      expectedSnapshotVersion: 1,
      acknowledgements: { residualPortfolioGaps: false },
    },
    'fixed-key',
  ]);
  expect(s.store.getSnapshot().selection).toEqual(s.response);
  expect(s.decision.inputs.snapshot).toEqual(snapshot);
  await s.store.select('server-plan-0', false);
  expect(s.api.select).toHaveBeenCalledTimes(1);
});
test('freshness preflight rejects stale selections and discovers existing selection', async () => {
  const s = setup();
  await s.store.evaluate(mainRequest);
  s.detail.current = { snapshotVersion: 2, stale: true };
  await s.store.select('server-plan-0', false);
  expect(s.store.getSnapshot().error?.code).toBe('STALE_DECISION');
  expect(s.api.select).not.toHaveBeenCalled();
  s.detail.selection = s.response;
  await s.store.select('server-plan-0', false);
  expect(s.store.getSnapshot().selection).toEqual(s.response);
});
test('lost selection response persists across new store/reload and identical retry ignores newer freshness', async () => {
  const s = setup();
  await s.store.evaluate(mainRequest);
  s.api.select.mockRejectedValueOnce(new ApiError('NETWORK_ERROR'));
  await s.store.select('server-plan-0', false);
  expect(s.store.getSnapshot().uncertain).toBe(true);
  expect(s.store.edit()).toBe(false);
  const retry = createDecisionStore(s.storage, s.api, s.key);
  expect(retry.getSnapshot().recovered).toBe(true);
  s.detail.current = { snapshotVersion: 2, stale: true };
  s.detail.selection = s.response;
  await retry.recover();
  expect(s.api.detail).toHaveBeenCalledTimes(2);
  expect(s.api.select.mock.calls[1]?.slice(0, 3)).toEqual(s.api.select.mock.calls[0]?.slice(0, 3));
  expect(s.key).toHaveBeenCalledTimes(1);
  expect(retry.getSnapshot().selection).toEqual(s.response);
});
test.each([
  ['STALE_SNAPSHOT', 409],
  ['INCOMPATIBLE_DECISION', 409],
  ['DECISION_ALREADY_SELECTED', 409],
  ['IDEMPOTENCY_CONFLICT', 409],
  ['PLAN_UNSELECTABLE', 422],
  ['RESIDUAL_GAPS_ACKNOWLEDGEMENT_REQUIRED', 422],
  ['INVALID_REQUEST', 400],
  ['JSON_REQUIRED', 400],
  ['ROUTE_NOT_FOUND', 404],
  ['BUSINESS_NOT_FOUND', 404],
  ['STALE_DECISION', 409],
  ['PLAN_NOT_FOUND', 422],
  ['INVALID_STORED_PLAN', 422],
  ['DECISION_NOT_FOUND', 404],
])('preserves definitive %s error', async (code, status) => {
  const s = setup();
  await s.store.evaluate(mainRequest);
  s.api.select.mockRejectedValueOnce(new ApiError(code as string, status as number, 'ref'));
  await s.store.select('server-plan-0', false);
  expect(s.store.getSnapshot()).toMatchObject({
    uncertain: false,
    error: { code, status, correlationId: 'ref' },
  });
});
test('503 is uncertain and never automatically retried', async () => {
  const s = setup();
  await s.store.evaluate(mainRequest);
  s.api.select.mockRejectedValueOnce(new ApiError('DATABASE_UNAVAILABLE', 503));
  await s.store.select('server-plan-0', false);
  expect(s.store.getSnapshot().uncertain).toBe(true);
  expect(s.api.select).toHaveBeenCalledTimes(1);
});
test('storage failure prevents request dispatch', async () => {
  const s = setup();
  const store = createDecisionStore(
    {
      ...s.storage,
      setItem() {
        throw new Error('denied');
      },
    },
    s.api,
  );
  await store.evaluate(mainRequest);
  await store.select('server-plan-0', false);
  expect(s.api.select).not.toHaveBeenCalled();
  expect(store.getSnapshot().error?.code).toBe('RECOVERY_STORAGE_UNAVAILABLE');
});
test('evaluation failure does not automatically retry', async () => {
  const s = setup();
  s.api.evaluate.mockRejectedValueOnce(new ApiError('NETWORK_ERROR'));
  await s.store.evaluate(mainRequest);
  expect(s.api.evaluate).toHaveBeenCalledTimes(1);
  expect(s.store.getSnapshot().decision).toBeNull();
});
test('selection timeout retains original attempt and ignores late completion', async () => {
  vi.useFakeTimers();
  const s = setup();
  await s.store.evaluate(mainRequest);
  const pending = deferred<SelectionResponse>();
  s.api.select.mockReturnValueOnce(pending.promise);
  const call = s.store.select('server-plan-0', false);
  await vi.advanceTimersByTimeAsync(15001);
  await call;
  expect(s.store.getSnapshot().uncertain).toBe(true);
  pending.resolve(s.response);
  await Promise.resolve();
  expect(s.store.getSnapshot().selection).toBeNull();
});
test('real API wrappers send paths, JSON and idempotency header and reject mismatched IDs', async () => {
  const s = setup();
  const request = vi.spyOn(globalThis, 'fetch');
  request.mockResolvedValueOnce(Response.json(s.decision));
  await evaluateDecision(mainRequest, new AbortController().signal);
  expect(request.mock.calls[0]?.[0]).toBe('/api/decisions/evaluate');
  request.mockResolvedValueOnce(Response.json(s.detail));
  await fetchDecision(s.decision.id, new AbortController().signal);
  request.mockResolvedValueOnce(Response.json(s.response));
  await selectDecision(
    s.decision.id,
    {
      planId: 'server-plan-0',
      expectedSnapshotVersion: 1,
      acknowledgements: { residualPortfolioGaps: false },
    },
    'key',
    new AbortController().signal,
  );
  expect(request.mock.calls[2]?.[1]?.headers).toMatchObject({ 'Idempotency-Key': 'key' });
  request.mockResolvedValueOnce(
    Response.json({ ...s.detail, decision: { ...s.decision, id: 'wrong' } }),
  );
  await expect(fetchDecision(s.decision.id, new AbortController().signal)).rejects.toMatchObject({
    code: 'INVALID_RESPONSE',
  });
});

test('full target coverage retains unrelated portfolio gaps and requires acknowledgement', async () => {
  const s = portfolioFixture().snapshot;
  const d = decisionFixture(
    {
      ...s,
      accounts: s.accounts.map((a) => (a.id === 'C' ? { ...a, settledBalanceCents: 500000 } : a)),
    },
    { transfers: [], alternativeDestinationAccountId: 'B' },
  );
  expect(isSavedDecision(d)).toBe(true);
  expect(d.results.alternatives).toMatchObject({
    coverage: 'FULL_PLAN',
    selectionEligibility: 'REQUIRES_GAP_ACKNOWLEDGEMENT',
  });
  if (!d.results.alternatives?.valid) throw new Error('Alternative');
  const candidate = d.results.alternatives.candidates[0]!;
  expect(
    candidate.evaluation.postTransfer?.accounts.find((a) => a.accountId === 'C')?.fundingGapCents,
  ).toBe(100000);
  const html = renderToStaticMarkup(
    createElement(Assessment, { decision: d, evaluation: candidate.evaluation }),
  );
  expect(html).toContain('Office renovation');
  expect(html).toContain('$1,000.00');
  const fixture = setup();
  fixture.api.evaluate.mockResolvedValue(d);
  fixture.api.detail.mockResolvedValue({
    decision: d,
    selection: null,
    current: { snapshotVersion: 1, stale: false },
  });
  await fixture.store.evaluate(d.inputs.request);
  await fixture.store.select(d.results.plans[0]!.id, false);
  expect(fixture.api.select).not.toHaveBeenCalled();
  expect(fixture.store.getSnapshot().error?.code).toBe('RESIDUAL_GAPS_ACKNOWLEDGEMENT_REQUIRED');
  await fixture.store.select(d.results.plans[0]!.id, true);
  expect(fixture.api.select.mock.calls[0]?.[1].acknowledgements.residualPortfolioGaps).toBe(true);
});
test('no permitted donor yields NO_PLAN_FOUND with no stored or selectable plan', () => {
  const s = portfolioFixture().snapshot;
  const d = decisionFixture(
    { ...s, accounts: s.accounts.map((a) => ({ ...a, outgoingTransfersAllowed: false })) },
    { transfers: [], alternativeDestinationAccountId: 'B' },
  );
  expect(isSavedDecision(d)).toBe(true);
  expect(d.results.alternatives).toMatchObject({ status: 'NO_PLAN_FOUND', candidates: [] });
  expect(d.results.plans).toEqual([]);
});
test('invalid same-account proposal preserves actual issue and blocks selection', () => {
  const d = decisionFixture(undefined, {
    transfers: [{ sourceAccountId: 'A', destinationAccountId: 'A', amountCents: 100 }],
    alternativeDestinationAccountId: null,
  });
  expect(isSavedDecision(d)).toBe(true);
  expect(selectable(d.results.original)).toBe(false);
  expect(
    renderToStaticMarkup(
      createElement(Assessment, { decision: d, evaluation: d.results.original }),
    ),
  ).toContain('SAME_ACCOUNT_TRANSFER');
});
test('late failed evaluation cannot erase a newer success', async () => {
  const s = setup(),
    pending = deferred<ReturnType<typeof decisionFixture>>();
  s.api.evaluate.mockReturnValueOnce(pending.promise);
  const old = s.store.evaluate(mainRequest);
  s.store.edit();
  await s.store.evaluate(mainRequest);
  pending.reject(new ApiError('NETWORK_ERROR'));
  await old;
  expect(s.store.getSnapshot().decision).toEqual(s.decision);
  expect(s.store.getSnapshot().error).toBeNull();
});
test('navigation cancels a selection preflight before it can dispatch', async () => {
  const s = setup(),
    pending = deferred<DecisionDetail>();
  await s.store.evaluate(mainRequest);
  s.api.detail.mockReturnValueOnce(pending.promise);
  const selection = s.store.select('server-plan-0', false);
  s.store.cancelEvaluation();
  pending.resolve(s.detail);
  await selection;
  expect(s.api.select).not.toHaveBeenCalled();
  expect(s.store.getSnapshot().busy).toBe(false);
});
test('navigation during dispatched selection preserves original immutable attempt', async () => {
  const s = setup(),
    pending = deferred<SelectionResponse>();
  await s.store.evaluate(mainRequest);
  s.api.select.mockReturnValueOnce(pending.promise);
  const selection = s.store.select('server-plan-0', false);
  await vi.waitFor(() => expect(s.api.select).toHaveBeenCalledTimes(1));
  const attempt = s.store.getSnapshot().attempt!;
  expect(Object.isFrozen(attempt.request.acknowledgements)).toBe(true);
  s.store.cancelEvaluation();
  expect(s.store.getSnapshot().attempt).toBe(attempt);
  expect(s.store.getSnapshot().busy).toBe(true);
  pending.reject(new ApiError('NETWORK_ERROR'));
  await selection;
  expect(s.store.getSnapshot().uncertain).toBe(true);
});
test.each([
  new ApiError('HTTP_ERROR', 408),
  new ApiError('HTTP_ERROR', 404),
  new ApiError('INVALID_RESPONSE', 200),
  new ApiError('REQUEST_CANCELLED'),
])('untrusted transport failure keeps uncertain attempt %#', async (error) => {
  const s = setup();
  await s.store.evaluate(mainRequest);
  s.api.select.mockRejectedValueOnce(error);
  await s.store.select('server-plan-0', false);
  expect(s.store.getSnapshot().uncertain).toBe(true);
  expect(s.store.getSnapshot().attempt?.key).toBe('fixed-key');
});
test('reload recovery detail failure preserves original attempt without retrying selection', async () => {
  const s = setup();
  await s.store.evaluate(mainRequest);
  s.api.select.mockRejectedValueOnce(new ApiError('NETWORK_ERROR'));
  await s.store.select('server-plan-0', false);
  const recovered = createDecisionStore(s.storage, s.api);
  s.api.detail.mockRejectedValueOnce(new ApiError('DATABASE_UNAVAILABLE', 503));
  await recovered.recover();
  expect(s.api.select).toHaveBeenCalledTimes(1);
  expect(recovered.getSnapshot().attempt?.key).toBe('fixed-key');
  expect(recovered.getSnapshot().uncertain).toBe(true);
});
test('a different existing selection is reported even when recovery journal cleanup fails', async () => {
  const s = setup();
  await s.store.evaluate(mainRequest);
  s.api.select.mockRejectedValueOnce(new ApiError('NETWORK_ERROR'));
  await s.store.select('server-plan-0', false);
  s.detail.selection = { ...s.response, planId: 'different-server-plan' };
  const recovered = createDecisionStore(
    {
      ...s.storage,
      removeItem() {
        throw new Error('Storage unavailable');
      },
    },
    s.api,
  );
  await recovered.recover();
  expect(recovered.getSnapshot()).toMatchObject({
    selection: { planId: 'different-server-plan' },
    uncertain: false,
    error: { code: 'DECISION_ALREADY_SELECTED' },
  });
  expect(s.api.select).toHaveBeenCalledTimes(1);
});
test('malformed recovery journal locks new requests instead of silently abandoning uncertainty', async () => {
  const s = setup();
  s.storage.setItem('funding-guard-selection-attempt-v1', '{bad');
  const recovered = createDecisionStore(s.storage, s.api);
  await recovered.evaluate(mainRequest);
  expect(recovered.getSnapshot().uncertain).toBe(true);
  expect(s.api.evaluate).not.toHaveBeenCalled();
});
test('mismatched selection response remains uncertain with the original key', async () => {
  const s = setup();
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(
    Response.json({ ...s.response, planId: 'wrong' }),
  );
  await expect(
    selectDecision(
      s.decision.id,
      {
        planId: 'server-plan-0',
        expectedSnapshotVersion: 1,
        acknowledgements: { residualPortfolioGaps: false },
      },
      'key',
      new AbortController().signal,
    ),
  ).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
});

test('canonical records cannot use different IDs for original and alternative roles', () => {
  const d = structuredClone(decisionFixture());
  const plan = d.results.plans[0]!;
  d.results.plans = [
    { ...plan, roles: ['ORIGINAL'] },
    { ...plan, id: 'different', roles: ['ALTERNATIVE'] },
  ];
  expect(isSavedDecision(d)).toBe(false);
});
test('plan matching ignores stored array order and matches exact amounts', () => {
  const s = portfolioFixture().snapshot;
  const d = decisionFixture({
    ...s,
    obligations: s.obligations.map((o) =>
      o.id === 'bill-a' ? { ...o, outstandingAmountCents: 1000000 } : o,
    ),
  });
  if (!d.results.alternatives?.valid) throw new Error('Alternative');
  const candidate = d.results.alternatives.candidates[0]!;
  const id = storedPlan(d, candidate.transfers, 'ALTERNATIVE')!.id;
  d.results.plans.reverse();
  expect(storedPlan(d, [...candidate.transfers].reverse(), 'ALTERNATIVE')?.id).toBe(id);
  expect(
    storedPlan(
      d,
      candidate.transfers.map((t) => ({ ...t, amountCents: t.amountCents + 1 })),
      'ALTERNATIVE',
    ),
  ).toBeUndefined();
});

test.each([
  ['FUTURE_SELECTION_REJECTION', 409],
  ['INVALID_INPUT', 400], // Not an error code emitted by this backend.
  ['PLAN_UNSELECTABLE', 409],
  ['DECISION_ALREADY_SELECTED', 422],
  ['STALE_SNAPSHOT', 404],
  ['INVALID_REQUEST', 409],
  ['DECISION_NOT_FOUND', 400],
  ['PLAN_NOT_FOUND', 500],
])('unknown or unexpected %s / %s retains exact recovery journal and key', async (code, status) => {
  const s = setup();
  await s.store.evaluate(mainRequest);
  s.api.select.mockRejectedValueOnce(new ApiError(code as string, status as number, 'unknown-ref'));
  await s.store.select('server-plan-0', false);
  const attempt = s.store.getSnapshot().attempt!;
  const journal = s.storage.getItem('funding-guard-selection-attempt-v1');
  expect(journal).not.toBeNull();
  expect(JSON.parse(journal!)).toEqual(attempt);
  expect(s.store.getSnapshot()).toMatchObject({
    uncertain: true,
    selection: null,
    error: { code, status, correlationId: 'unknown-ref' },
  });
  expect(Object.isFrozen(attempt.request)).toBe(true);
  const recovered = createDecisionStore(s.storage, s.api, s.key);
  s.api.select.mockRejectedValueOnce(new ApiError(code as string, status as number, 'retry-ref'));
  await recovered.recover();
  expect(s.storage.getItem('funding-guard-selection-attempt-v1')).toBe(journal);
  expect(recovered.getSnapshot().attempt).toEqual(attempt);
  expect(recovered.getSnapshot().uncertain).toBe(true);
  expect(s.api.select.mock.calls[1]?.slice(0, 3)).toEqual(s.api.select.mock.calls[0]?.slice(0, 3));
  expect(s.key).toHaveBeenCalledTimes(1);
});

test('same-plan selection by another key is reconciled after original replay is rejected', async () => {
  const s = setup();
  await s.store.evaluate(mainRequest);
  s.api.select.mockRejectedValueOnce(new ApiError('NETWORK_ERROR'));
  await s.store.select('server-plan-0', false);
  s.detail.selection = { ...s.response, id: 'other-client-selection' };
  s.api.select.mockRejectedValueOnce(new ApiError('DECISION_ALREADY_SELECTED', 409, 'already-ref'));
  const recovered = createDecisionStore(s.storage, s.api, s.key);
  await recovered.recover();
  expect(recovered.getSnapshot()).toMatchObject({
    selection: s.detail.selection,
    selectionOrigin: 'EXISTING',
    uncertain: false,
    attempt: null,
    error: { code: 'DECISION_ALREADY_SELECTED', status: 409, correlationId: 'already-ref' },
  });
  expect(s.storage.getItem('funding-guard-selection-attempt-v1')).toBeNull();
  expect(s.api.select.mock.calls[1]?.slice(0, 3)).toEqual(s.api.select.mock.calls[0]?.slice(0, 3));
  expect(s.key).toHaveBeenCalledTimes(1);
  await recovered.select('server-plan-0', false);
  expect(s.api.select).toHaveBeenCalledTimes(2);
});

test('confirmed same-plan selection with different acknowledgements is never overwritten or replayed', async () => {
  const s = setup();
  await s.store.evaluate(mainRequest);
  s.api.select.mockRejectedValueOnce(new ApiError('NETWORK_ERROR'));
  await s.store.select('server-plan-0', false);
  s.detail.selection = {
    ...s.response,
    id: 'other-selection',
    acknowledgements: { residualPortfolioGaps: true },
  };
  const recovered = createDecisionStore(s.storage, s.api, s.key);
  await recovered.recover();
  expect(recovered.getSnapshot()).toMatchObject({
    selection: { id: 'other-selection', acknowledgements: { residualPortfolioGaps: true } },
    selectionOrigin: 'EXISTING',
    uncertain: false,
    error: { code: 'DECISION_ALREADY_SELECTED' },
  });
  expect(s.api.select).toHaveBeenCalledTimes(1);
  expect(s.key).toHaveBeenCalledTimes(1);
});

test('known existing record remains visible while replay is still uncertain', async () => {
  const s = setup();
  await s.store.evaluate(mainRequest);
  s.api.select.mockRejectedValueOnce(new ApiError('NETWORK_ERROR'));
  await s.store.select('server-plan-0', false);
  const attempt = s.store.getSnapshot().attempt;
  s.detail.selection = s.response;
  s.api.select.mockRejectedValueOnce(new ApiError('UNKNOWN_REPLAY_ERROR', 409, 'uncertain-ref'));
  await s.store.recover();
  expect(s.store.getSnapshot()).toMatchObject({
    selection: s.response,
    selectionOrigin: 'EXISTING',
    uncertain: true,
    attempt,
    error: { code: 'UNKNOWN_REPLAY_ERROR', correlationId: 'uncertain-ref' },
  });
  expect(s.key).toHaveBeenCalledTimes(1);
});

test('successful identical replay confirms original request after stale detail', async () => {
  const s = setup();
  await s.store.evaluate(mainRequest);
  s.api.select.mockRejectedValueOnce(new ApiError('NETWORK_ERROR'));
  await s.store.select('server-plan-0', false);
  s.detail.selection = s.response;
  s.detail.current = { snapshotVersion: 2, stale: true };
  const recovered = createDecisionStore(s.storage, s.api, s.key);
  await recovered.recover();
  expect(recovered.getSnapshot()).toMatchObject({
    selection: s.response,
    selectionOrigin: 'REQUEST',
    intelligenceInvalidated: true,
    uncertain: false,
    attempt: null,
    error: null,
  });
  expect(s.api.select.mock.calls[1]?.slice(0, 3)).toEqual(s.api.select.mock.calls[0]?.slice(0, 3));
  expect(s.key).toHaveBeenCalledTimes(1);
});

test.each(['STALE_DECISION', 'STALE_SNAPSHOT', 'INCOMPATIBLE_DECISION'])(
  '%s from selection invalidates intelligence until a new saved decision',
  async (code) => {
    const s = setup();
    await s.store.evaluate(mainRequest);
    const plan = s.decision.results.plans[0]!.id;
    s.api.select.mockRejectedValueOnce(new ApiError(code, 409));
    await s.store.select(plan, false);
    expect(s.store.getSnapshot()).toMatchObject({
      decision: s.decision,
      intelligenceInvalidated: true,
      error: { code },
      attempt: null,
      uncertain: false,
    });
    const detail = deferred<DecisionDetail>();
    s.api.detail.mockReturnValueOnce(detail.promise);
    const retry = s.store.select(plan, false);
    expect(s.store.getSnapshot()).toMatchObject({
      decision: s.decision,
      error: null,
      intelligenceInvalidated: true,
    });
    detail.resolve(s.detail);
    await retry;
    expect(s.store.getSnapshot()).toMatchObject({
      intelligenceInvalidated: true,
      selectionOrigin: 'REQUEST',
    });
    const next = { ...s.decision, id: 'fresh-evaluation', snapshotVersion: 2 };
    s.api.evaluate.mockResolvedValueOnce(next);
    await s.store.evaluate(mainRequest);
    expect(s.store.getSnapshot()).toMatchObject({ decision: next, intelligenceInvalidated: false });
  },
);

test('an unexpected stale status preserves the journal without asserting freshness invalidation', async () => {
  const s = setup();
  await s.store.evaluate(mainRequest);
  s.api.select.mockRejectedValueOnce(new ApiError('STALE_SNAPSHOT', 500));
  await s.store.select(s.decision.results.plans[0]!.id, false);
  expect(s.store.getSnapshot()).toMatchObject({
    intelligenceInvalidated: false,
    uncertain: true,
    attempt: { key: 'fixed-key' },
  });
});

test('a definitive explanation conflict can mark only its saved decision stale', async () => {
  const s = setup();
  await s.store.evaluate(mainRequest);
  s.store.invalidateDecision('different-decision', s.decision.snapshotVersion);
  s.store.invalidateDecision(s.decision.id, s.decision.snapshotVersion - 1);
  expect(s.store.getSnapshot().intelligenceInvalidated).toBe(false);
  s.store.invalidateDecision(s.decision.id, s.decision.snapshotVersion);
  expect(s.store.getSnapshot()).toMatchObject({
    intelligenceInvalidated: true,
    decision: s.decision,
    attempt: null,
    selection: null,
  });
  const next = { ...s.decision, id: 'fresh-evaluation', snapshotVersion: 2 };
  s.api.evaluate.mockResolvedValueOnce(next);
  await s.store.evaluate(mainRequest);
  s.store.invalidateDecision(s.decision.id, s.decision.snapshotVersion);
  expect(s.store.getSnapshot()).toMatchObject({ decision: next, intelligenceInvalidated: false });
});
