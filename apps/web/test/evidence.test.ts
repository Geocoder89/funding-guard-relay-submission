import type { fetchEvidence } from '../src/api/evidence';
import { expect, test, vi, afterEach } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  evidenceRequest,
  reviewRequest,
  evidenceFixture,
  confirmedFixture,
  memoryStorage,
} from './evidence.fixture';
import { portfolioFixture } from './portfolio.fixture';
import {
  parseEvidenceUsd,
  evidenceInput,
  emptyEvidenceDraft,
  reviewInput,
} from '../src/evidence/forms';
import {
  isEvidence,
  historyGuard,
  historyPath,
  submitEvidence,
  reviewEvidence,
} from '../src/api/evidence';
import { ApiError } from '../src/api/client';
import { createEvidenceMutationStore } from '../src/evidence/store';
import { createPageStore } from '../src/history/store';
import { createWorkspace } from '../src/evidence/workspace';
import { EvidenceRecord, MutationNotice, evidenceForDisplay } from '../src/evidence/Evidence';
import type { EvidenceResponse, HistoryResponse } from '@funding-guard/contracts';
afterEach(() => vi.useRealTimers());
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((r, j) => {
    resolve = r;
    reject = j;
  });
  return { promise, resolve, reject };
}
function setup() {
  const record = evidenceFixture(),
    p = portfolioFixture();
  p.snapshot = {
    ...p.snapshot,
    version: 2,
    evidence: [
      {
        id: record.id,
        businessId: p.snapshot.businessId,
        matchedObligationId: 'bill-a',
        status: record.status,
        material: true,
      },
    ],
  };
  const api = {
    submit: vi.fn<typeof submitEvidence>(async () => ({ evidence: record, snapshotVersion: 2 })),
    review: vi.fn<typeof reviewEvidence>(async () => ({
      evidence: confirmedFixture(),
      snapshotVersion: 3,
    })),
    portfolio: vi.fn(async () => p),
    list: vi.fn<typeof fetchEvidence>(async () => ({ items: [record], next: null })),
  };
  const storage = memoryStorage(),
    invalidate = vi.fn();
  return {
    record,
    p,
    api,
    storage,
    invalidate,
    store: createEvidenceMutationStore(storage, api, () => true, invalidate),
  };
}
test.each([
  ['0', 0],
  ['0.00', 0],
  ['0.01', 1],
  ['1.2', 120],
  ['90071992547409.91', Number.MAX_SAFE_INTEGER],
])('evidence amount %s', (value, cents) => expect(parseEvidenceUsd(value as string)).toBe(cents));
test.each(['', '-1', '1e3', '01', '1.001', '1,000', '90071992547409.92'])(
  'reject unsafe evidence amount %s',
  (value) => expect(() => parseEvidenceUsd(value)).toThrow(),
);
test('nullable manual observations do not infer financial facts', () => {
  const p = portfolioFixture();
  const input = evidenceInput(
    {
      ...emptyEvidenceDraft(),
      sourceReference: 'note',
      originalText: 'Uncertain supplier information',
      observedAt: '2026-12-02T10:00:00Z',
    },
    p,
  );
  expect(input.observation).toEqual({
    candidateObligationId: null,
    comparedRevisionId: null,
    amountCents: null,
    amountMeaning: 'UNKNOWN',
    currency: null,
    dueDate: null,
    excerpt: null,
    ambiguities: [],
  });
});
test('evidence uses captured revision, permits zero and retains invoice meaning', () => {
  const p = portfolioFixture();
  const d = {
    ...emptyEvidenceDraft(),
    sourceReference: 'invoice',
    originalText: 'Total invoice 10000, already paid 2000.',
    observedAt: '2026-12-02T10:00:00Z',
    candidateObligationId: 'bill-a',
    amount: '0',
    amountMeaning: 'INVOICE_TOTAL' as const,
  };
  const request = evidenceInput(d, p);
  expect(request.observation).toMatchObject({
    amountCents: 0,
    comparedRevisionId: 'bill-a-revision-1',
    amountMeaning: 'INVOICE_TOTAL',
  });
  expect(request.expectedSnapshotVersion).toBe(1);
});
test('source excerpts and field limits use actual strict contracts', () => {
  const p = portfolioFixture(),
    d = {
      ...emptyEvidenceDraft(),
      sourceReference: 'x',
      originalText: 'source',
      observedAt: '2026-12-02T10:00:00Z',
    };
  expect(() => evidenceInput({ ...d, excerpt: 'missing' }, p)).toThrow();
  expect(() => evidenceInput({ ...d, sourceReference: 'x'.repeat(501) }, p)).toThrow();
  expect(() =>
    evidenceInput({ ...d, ambiguities: Array(21).fill('unknown').join('\n') }, p),
  ).toThrow();
});
test('confirmation requires explicit fields and preserves mandatory by omission', () => {
  const p = portfolioFixture(),
    e = evidenceFixture(),
    d = {
      obligationId: 'bill-a',
      amount: '10000',
      dueDate: '2026-12-01',
      reason: 'Verified',
      verified: true,
    };
  expect(reviewInput('CONFIRM', d, e, p)).toMatchObject({
    expectedSnapshotVersion: 1,
    expectedRevisionId: 'bill-a-revision-1',
    correction: { outstandingAmountCents: 1000000 },
  });
  expect(reviewInput('CONFIRM', d, e, p)).not.toHaveProperty('correction.mandatory');
  expect(() => reviewInput('CONFIRM', { ...d, verified: false }, e, p)).toThrow();
  expect(() => reviewInput('CONFIRM', { ...d, amount: '' }, e, p)).toThrow();
  expect(() => reviewInput('CONFIRM', { ...d, obligationId: 'bill-b' }, e, p)).toThrow();
});
test('unmatched evidence may resolve an open target but a stale compared revision cannot be confirmed', () => {
  const p = portfolioFixture(),
    d = {
      obligationId: 'bill-a',
      amount: '8000',
      dueDate: '2026-12-01',
      reason: 'Verified',
      verified: true,
    };
  expect(
    reviewInput(
      'CONFIRM',
      d,
      { ...evidenceFixture(), matchedObligationId: null, comparedRevisionId: null },
      p,
    ),
  ).toMatchObject({ expectedRevisionId: 'bill-a-revision-1' });
  const stale = { ...evidenceFixture(), comparedRevisionId: 'old-revision' };
  expect(() => reviewInput('CONFIRM', d, stale, p)).toThrow(/no longer current/);
  expect(reviewInput('DISMISS', d, stale, p)).toMatchObject({
    expectedRevisionId: 'bill-a-revision-1',
    action: 'DISMISS',
  });
  expect(() => reviewInput('DISMISS', { ...d, reason: '' }, stale, p)).toThrow();
});
test('response guards reject contradictory review metadata and preserve nullable fields', () => {
  expect(isEvidence(evidenceFixture())).toBe(true);
  expect(isEvidence(confirmedFixture())).toBe(true);
  expect(isEvidence({ ...evidenceFixture(), resultingRevisionId: 'invented' })).toBe(false);
  expect(isEvidence({ ...confirmedFixture(), matchedObligationId: 'bill-b' })).toBe(false);
  expect(isEvidence({ ...confirmedFixture(), reviewedAt: null })).toBe(false);
  expect(
    isEvidence({
      ...evidenceFixture(),
      observation: {
        ...evidenceFixture().observation,
        amountCents: null,
        currency: null,
        dueDate: null,
        excerpt: null,
      },
    }),
  ).toBe(true);
});
test('history requires next with both cursor components, not nextCursor', () => {
  const guard = historyGuard(isEvidence);
  expect(guard({ items: [], next: null })).toBe(true);
  expect(guard({ items: [], next: { beforeAt: '2026-12-02T10:00:00Z', beforeId: 'id' } })).toBe(
    true,
  );
  expect(guard({ items: [], next: { beforeId: 'id' } })).toBe(false);
  expect(guard({ items: [], nextCursor: null })).toBe(false);
  expect(guard({ items: [evidenceFixture(), evidenceFixture()], next: null })).toBe(false);
  expect(
    historyPath('/api/evidence', { beforeAt: '2026-12-02T10:00:00Z', beforeId: 'row' }, 10),
  ).toContain('beforeAt=');
  expect(
    historyPath('/api/evidence', { beforeAt: '2026-12-02T10:00:00Z', beforeId: 'row' }, 10),
  ).toContain('beforeId=row');
});
test('mutations have no idempotency header and mismatched success remains invalid', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch');
  fetch.mockResolvedValueOnce(Response.json({ evidence: evidenceFixture(), snapshotVersion: 2 }));
  await submitEvidence(evidenceRequest, new AbortController().signal);
  expect(fetch.mock.calls[0]?.[1]?.headers).not.toHaveProperty('Idempotency-Key');
  fetch.mockResolvedValueOnce(Response.json({ evidence: confirmedFixture(), snapshotVersion: 3 }));
  await reviewEvidence('evidence-1', reviewRequest, new AbortController().signal);
  fetch.mockResolvedValueOnce(Response.json({ evidence: confirmedFixture(), snapshotVersion: 2 }));
  await expect(
    reviewEvidence('evidence-1', reviewRequest, new AbortController().signal),
  ).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
});
test('duplicate clicks dispatch one immutable mutation and invalidate before/after', async () => {
  const s = setup(),
    pending = deferred<Awaited<ReturnType<typeof submitEvidence>>>();
  s.api.submit.mockReturnValueOnce(pending.promise);
  const input = structuredClone(evidenceRequest);
  const first = s.store.dispatch({ kind: 'SUBMIT', request: input });
  const intent = s.store.getSnapshot().intent!;
  input.originalText = 'changed';
  await s.store.dispatch({ kind: 'SUBMIT', request: evidenceRequest });
  expect(s.api.submit).toHaveBeenCalledTimes(1);
  expect(Object.isFrozen(intent.request)).toBe(true);
  pending.resolve({ evidence: s.record, snapshotVersion: 2 });
  await first;
  expect(s.store.getSnapshot()).toMatchObject({
    uncertain: false,
    intent: null,
    record: s.record,
    confirmedVersion: 2,
  });
  expect(s.invalidate).toHaveBeenCalledTimes(2);
});
test.each([
  new ApiError('NETWORK_ERROR'),
  new ApiError('INVALID_RESPONSE', 200),
  new ApiError('REQUEST_CANCELLED'),
  new ApiError('DATABASE_UNAVAILABLE', 503),
  new ApiError('UNKNOWN_ERROR', 409),
  new ApiError('STALE_REVISION', 422),
])('unknown mutation outcome retains journal %#', async (error) => {
  const s = setup();
  s.api.submit.mockRejectedValueOnce(error);
  await s.store.dispatch({ kind: 'SUBMIT', request: evidenceRequest });
  expect(s.store.getSnapshot().uncertain).toBe(true);
  const journal = s.storage.getItem('funding-guard-evidence-intent-v1');
  expect(journal).not.toBeNull();
  await s.store.dispatch({ kind: 'SUBMIT', request: evidenceRequest });
  expect(s.api.submit).toHaveBeenCalledTimes(1);
  const recovered = createEvidenceMutationStore(s.storage, s.api);
  expect(recovered.getSnapshot().intent).toEqual(s.store.getSnapshot().intent);
  expect(recovered.getSnapshot().uncertain).toBe(true);
});
test.each([
  ['STALE_SNAPSHOT', 409],
  ['STALE_REVISION', 409],
  ['EVIDENCE_ALREADY_REVIEWED', 422],
  ['INVALID_REVIEW_TARGET', 422],
  ['INVALID_FINANCIAL_CORRECTION', 422],
])('recognized review rejection %s requires reconsideration', async (code, status) => {
  const s = setup();
  s.api.review.mockRejectedValueOnce(new ApiError(code as string, status as number, 'ref'));
  await s.store.dispatch({ kind: 'REVIEW', id: s.record.id, request: reviewRequest });
  expect(s.store.getSnapshot()).toMatchObject({
    uncertain: false,
    intent: null,
    error: { code, status, correlationId: 'ref' },
  });
  expect(s.store.getSnapshot().note).toContain('reconsider');
});
test('lost submission reconciliation never equates matching history with original success', async () => {
  const s = setup();
  s.api.submit.mockRejectedValueOnce(new ApiError('NETWORK_ERROR'));
  await s.store.dispatch({ kind: 'SUBMIT', request: evidenceRequest });
  await s.store.reconcile();
  expect(s.store.getSnapshot().uncertain).toBe(true);
  expect(s.api.submit).toHaveBeenCalledTimes(1);
  expect(s.store.adoptSubmission(s.record.id, false)).toBe(false);
  expect(s.store.adoptSubmission('missing', true)).toBe(false);
  expect(s.store.adoptSubmission(s.record.id, true)).toBe(true);
  expect(s.store.getSnapshot()).toMatchObject({
    outcome: 'EXISTING',
    confirmedVersion: null,
    uncertain: false,
  });
  expect(s.store.getSnapshot().note).toContain('does not prove');
});
test('lost review response is reconciled from the specific reviewed record without retry', async () => {
  const s = setup();
  s.api.review.mockRejectedValueOnce(new ApiError('NETWORK_ERROR'));
  await s.store.dispatch({ kind: 'REVIEW', id: s.record.id, request: reviewRequest });
  s.api.list.mockResolvedValueOnce({ items: [confirmedFixture()], next: null });
  await s.store.reconcile();
  expect(s.store.getSnapshot()).toMatchObject({
    outcome: 'EXISTING',
    record: { status: 'CONFIRMED', resultingRevisionId: 'revision-2' },
    uncertain: false,
  });
  expect(s.api.review).toHaveBeenCalledTimes(1);
});
test('a pending review or absent submission remains uncertain after reads', async () => {
  const s = setup();
  s.api.review.mockRejectedValueOnce(new ApiError('NETWORK_ERROR'));
  await s.store.dispatch({ kind: 'REVIEW', id: s.record.id, request: reviewRequest });
  await s.store.reconcile();
  expect(s.store.getSnapshot().uncertain).toBe(true);
  expect(s.api.review).toHaveBeenCalledTimes(1);
});
test('request timeout is uncertain and late success cannot replace it', async () => {
  vi.useFakeTimers();
  const s = setup(),
    pending = deferred<Awaited<ReturnType<typeof submitEvidence>>>();
  s.api.submit.mockReturnValueOnce(pending.promise);
  const request = s.store.dispatch({ kind: 'SUBMIT', request: evidenceRequest });
  await vi.advanceTimersByTimeAsync(15001);
  await request;
  expect(s.store.getSnapshot().uncertain).toBe(true);
  pending.resolve({ evidence: s.record, snapshotVersion: 2 });
  await Promise.resolve();
  expect(s.store.getSnapshot().record).toBeNull();
});
test('conflicting workflows cannot dispatch while a stored evidence mutation is unresolved', async () => {
  const storage = memoryStorage();
  storage.setItem(
    'funding-guard-evidence-intent-v1',
    JSON.stringify({ kind: 'SUBMIT', request: evidenceRequest }),
  );
  const workspace = createWorkspace(storage);
  const fetch = vi.spyOn(globalThis, 'fetch');
  await workspace.decisions.evaluate({ transfers: [], alternativeDestinationAccountId: 'B' });
  expect(fetch).not.toHaveBeenCalled();
  expect(workspace.decisions.edit()).toBe(false);
});
test('selection recovery journal blocks evidence mutations without discarding either context', async () => {
  const storage = memoryStorage();
  const attempt = {
    decisionId: 'saved',
    key: 'same-key',
    request: {
      planId: 'plan',
      expectedSnapshotVersion: 1,
      acknowledgements: { residualPortfolioGaps: false },
    },
  };
  storage.setItem('funding-guard-selection-attempt-v1', JSON.stringify(attempt));
  const workspace = createWorkspace(storage);
  const fetch = vi.spyOn(globalThis, 'fetch');
  expect(await workspace.evidence.dispatch({ kind: 'SUBMIT', request: evidenceRequest })).toBe(
    false,
  );
  expect(fetch).not.toHaveBeenCalled();
  expect(workspace.decisions.getSnapshot().attempt).toEqual(attempt);
});
test('history protects late responses, deduplicates pages and preserves retry cursor', async () => {
  const pending = deferred<HistoryResponse<EvidenceResponse>>(),
    load = vi.fn<typeof fetchEvidence>();
  load
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValueOnce({
      items: [evidenceFixture()],
      next: { beforeAt: '2026-12-02T12:00:00Z', beforeId: 'evidence-1' },
    })
    .mockRejectedValueOnce(new ApiError('NETWORK_ERROR'))
    .mockResolvedValueOnce({
      items: [evidenceFixture(), { ...evidenceFixture(), id: 'older' }],
      next: null,
    });
  const store = createPageStore(load, (e: EvidenceResponse) => e.id);
  const old = store.refresh();
  await store.refresh();
  pending.resolve({ items: [], next: null });
  await old;
  expect(store.getSnapshot().items).toHaveLength(1);
  await Promise.all([store.more(), store.more()]);
  expect(load).toHaveBeenCalledTimes(3);
  expect(store.getSnapshot().next?.beforeId).toBe('evidence-1');
  await store.more();
  expect(store.getSnapshot().items).toHaveLength(2);
  expect(store.getSnapshot().next).toBeNull();
});
test('source is escaped, current facts labelled current and observation is distinct', () => {
  const e = {
    ...evidenceFixture(),
    originalText: '<script>unsafe</script>',
    observation: { ...evidenceFixture().observation, excerpt: null },
  };
  const html = renderToStaticMarkup(
    createElement(EvidenceRecord, { evidence: e, portfolio: portfolioFixture() }),
  );
  expect(html).toContain('&lt;script&gt;');
  expect(html).toContain('Manual observation');
  expect(html).toContain('Current verified facts');
  expect(html).toContain('$8,000.00');
  expect(html).toContain('$10,000.00');
});
test('uncertain notice exposes read-only reconciliation and no retry mutation control', async () => {
  const s = setup();
  s.api.submit.mockRejectedValueOnce(new ApiError('NETWORK_ERROR'));
  await s.store.dispatch({ kind: 'SUBMIT', request: evidenceRequest });
  const html = renderToStaticMarkup(createElement(MutationNotice, { store: s.store }));
  expect(html).toContain('Reconcile from server records');
  expect(html).toContain('no idempotency key');
  expect(html).not.toContain('Retry submission');
});

test('no journal storage means no mutation dispatch', async () => {
  const s = setup();
  const store = createEvidenceMutationStore(undefined, s.api);
  expect(await store.dispatch({ kind: 'SUBMIT', request: evidenceRequest })).toBe(false);
  expect(s.api.submit).not.toHaveBeenCalled();
});
test('read-only reconciliation failures and absent records cannot clear uncertainty', async () => {
  const s = setup();
  s.api.submit.mockRejectedValueOnce(new ApiError('NETWORK_ERROR'));
  await s.store.dispatch({ kind: 'SUBMIT', request: evidenceRequest });
  s.api.list.mockRejectedValueOnce(new ApiError('DATABASE_UNAVAILABLE', 503, 'ref'));
  await s.store.reconcile();
  expect(s.store.getSnapshot()).toMatchObject({ uncertain: true, error: { correlationId: 'ref' } });
  s.api.list.mockResolvedValueOnce({ items: [], next: null });
  await s.store.reconcile();
  expect(s.store.getSnapshot().uncertain).toBe(true);
  expect(s.store.adoptSubmission(s.record.id, true)).toBe(false);
  expect(s.api.submit).toHaveBeenCalledTimes(1);
});
test('another recorded review is preserved without overwriting its correction', async () => {
  const s = setup();
  s.api.review.mockRejectedValueOnce(new ApiError('NETWORK_ERROR'));
  await s.store.dispatch({ kind: 'REVIEW', id: s.record.id, request: reviewRequest });
  const other = {
    ...confirmedFixture(),
    humanCorrections: {
      ...reviewRequest,
      reason: 'Another reviewer verified 8000',
      correction: { ...reviewRequest.correction, outstandingAmountCents: 800000 },
    },
    reviewReason: 'Another reviewer verified 8000',
  };
  s.api.list.mockResolvedValueOnce({ items: [other], next: null });
  await s.store.reconcile();
  expect(s.store.getSnapshot()).toMatchObject({
    uncertain: false,
    record: other,
    outcome: 'EXISTING',
  });
  expect(s.store.getSnapshot().note).toContain('Another review');
  expect(s.api.review).toHaveBeenCalledTimes(1);
});
test('pagination cancellation prevents late response and refresh clears obsolete records', async () => {
  const pending = deferred<HistoryResponse<EvidenceResponse>>(),
    load = vi
      .fn<typeof fetchEvidence>()
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce({ items: [], next: null });
  const store = createPageStore(load, (e: EvidenceResponse) => e.id);
  const active = store.refresh();
  store.cancel();
  pending.resolve({ items: [evidenceFixture()], next: null });
  await active;
  expect(store.getSnapshot().items).toEqual([]);
  await store.refresh();
  expect(store.getSnapshot()).toMatchObject({ items: [], loaded: true, next: null, busy: false });
});
test('malformed or looping pagination fails without discarding prior rows', async () => {
  const next = { beforeAt: '2026-12-02T12:00:00Z', beforeId: 'evidence-1' },
    load = vi.fn<typeof fetchEvidence>().mockResolvedValue({ items: [evidenceFixture()], next });
  const store = createPageStore(load, (e: EvidenceResponse) => e.id);
  await store.refresh();
  await store.more();
  expect(store.getSnapshot().error?.code).toBe('INVALID_RESPONSE');
  expect(store.getSnapshot().items).toHaveLength(1);
});
test('historical detail is read-only, keeps saved figures and selection separate from eligibility', async () => {
  const { HistoryDetail } = await import('../src/history/History');
  const { decisionFixture } = await import('./decision.fixture');
  const decision = decisionFixture();
  const html = renderToStaticMarkup(
    createElement(HistoryDetail, {
      detail: { decision, selection: null, current: { snapshotVersion: 3, stale: true } },
      blocked: false,
      onReassess: () => {},
    }),
  );
  expect(html).toContain('Read-only historical assessment');
  expect(html).toContain('Stale: reassess');
  expect(html).toContain('No selection recorded');
  expect(html).not.toContain('Record simulated decision');
  expect(html).toContain('Reassess with current information');
  expect(html).not.toContain('Review and record it');
  expect(html).toContain('Saved top-ranked option');
  expect(html).toContain('$4,000.00');
});
test('valid page without next or invalid mutation evidence fields are rejected safely', () => {
  expect(historyGuard(isEvidence)({ items: [] })).toBe(false);
  expect(
    isEvidence({
      ...evidenceFixture(),
      observation: { ...evidenceFixture().observation, amountCents: Number.MAX_SAFE_INTEGER + 1 },
    }),
  ).toBe(false);
  expect(isEvidence({ ...evidenceFixture(), sourceType: 'AI_EXTRACTION' })).toBe(false);
});

test('confirmed server review is not rolled back visually by an older pending history page', () => {
  const pending = evidenceFixture(),
    confirmed = confirmedFixture();
  expect(evidenceForDisplay(pending.id, [pending], confirmed)).toEqual(confirmed);
  expect(evidenceForDisplay(pending.id, [confirmed], pending)).toEqual(confirmed);
  expect(evidenceForDisplay('missing', [confirmed], pending)).toBeNull();
});

test('an old matching source cannot unlock a submission that could still commit at its expected version', async () => {
  const s = setup();
  s.p.snapshot = { ...s.p.snapshot, version: 1 };
  s.api.submit.mockRejectedValueOnce(new ApiError('NETWORK_ERROR'));
  await s.store.dispatch({ kind: 'SUBMIT', request: evidenceRequest });
  await s.store.reconcile();
  expect(s.store.adoptSubmission(s.record.id, true)).toBe(false);
  expect(s.store.getSnapshot().uncertain).toBe(true);
  expect(s.storage.getItem('funding-guard-evidence-intent-v1')).not.toBeNull();
  expect(s.api.submit).toHaveBeenCalledTimes(1);
});

test('evidence details label the application-added span separately from the original provider output', () => {
  const evidence = evidenceFixture();
  const source = 'bill-a invoice total USD 10,000; remaining balance USD 8,000 due 2026-12-01';
  const start = source.indexOf('remaining');
  const raw = '{"excerpts":["' + source.slice(start) + '"]}';
  const html = renderToStaticMarkup(
    createElement(EvidenceRecord, {
      evidence: {
        ...evidence,
        originalText: source,
        extraction: {
          rawOutput: raw,
          metadata: {
            origin: 'BEDROCK',
            model: null,
            promptVersion: 'source-report-v4',
            schemaVersion: 'observation-excerpts-v2',
            expectedSnapshotVersion: 1,
            startedAt: evidence.observedAt,
            finishedAt: evidence.observedAt,
            latencyMs: 0,
            inputTokens: null,
            outputTokens: null,
            outcome: 'NEEDS_RESOLUTION',
            findings: [],
            contextRecovery: {
              version: 'shared-bill-context-v1',
              candidateIndex: 0,
              obligationId: 'bill-a',
              start: 0,
              end: source.length,
            },
            validated: {
              schemaVersion: 'observation-v1',
              ambiguities: [],
              candidates: [
                {
                  candidateObligationId: 'bill-a',
                  candidateProjectId: 'project-a',
                  reportedAmountText: '8,000',
                  amountCents: 800000,
                  amountMeaning: 'OUTSTANDING_BALANCE',
                  currency: 'USD',
                  dueDate: '2026-12-01',
                  missingFields: [],
                  ambiguities: [],
                  spans: [
                    { start, end: source.length, text: source.slice(start) },
                    { start: 0, end: source.length, text: source },
                  ],
                },
              ],
            },
          },
        },
      },
      portfolio: null,
    }),
  );
  expect(html.match(/Application-attached source context/g)).toHaveLength(1);
  expect(html).toContain('Context recovery attribution');
  expect(html).toContain('shared-bill-context-v1');
  expect(html).toContain(`UTF-16 offsets [0, ${source.length})`);
  expect(html).toContain('Extraction needs resolution');
  expect(html).toContain('Original provider output');
  expect(html).toContain('&quot;excerpts&quot;');
});

test.each([
  [429, 'AI_QUOTA_EXHAUSTED', false],
  [409, 'AI_PREVIOUS_ATTEMPT', true],
  [503, 'AI_OUTCOME_UNKNOWN', true],
  [503, 'AI_AUTHORIZATION_UNAVAILABLE', false],
] as const)(
  'governed extraction preserves source and expected recovery for %s %s',
  async (status, code, uncertain) => {
    const { api, storage } = setup();
    const extract = vi.fn(async () => {
      throw new ApiError(code, status, 'offline-test');
    });
    const store = createEvidenceMutationStore(storage, { ...api, extract });
    const { observation, ...source } = evidenceRequest;
    expect(observation.candidateObligationId).toBe('bill-a');
    const request = { ...source, expectedProvider: 'MOCK' as const };
    await store.dispatch({ kind: 'EXTRACT', request });
    expect(store.getSnapshot()).toMatchObject({
      uncertain,
      error: { code, correlationId: 'offline-test' },
      ...(uncertain ? { intent: { kind: 'EXTRACT', request } } : { rejectedExtraction: request }),
    });
    if (uncertain) await store.reconcile();
    else await store.dispatch({ kind: 'SUBMIT', request: evidenceRequest });
    expect(extract).toHaveBeenCalledOnce();
  },
);
