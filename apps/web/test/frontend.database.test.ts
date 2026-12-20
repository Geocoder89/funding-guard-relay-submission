import { beforeEach, afterEach, expect, test, vi } from 'vitest';
import { createTestDatabaseSchema } from '../../api/test/database.helpers.js';
import { seedSyntheticDatabase } from '../../api/src/persistence/seed.js';
import { createServices } from '../../api/src/application/services.js';
import { createApp } from '../../api/src/http/app.js';
import { evaluateDecision, fetchDecision, selectDecision } from '../src/api/decisions';
import { fetchPortfolio } from '../src/api/client';
import { createDecisionStore } from '../src/decisions/store';
import { storedPlan } from '../src/api/decision-response';
import type { Server } from 'node:http';
let db: Awaited<ReturnType<typeof createTestDatabaseSchema>>;
let service: ReturnType<typeof createServices>;
let server: Server;
const signal = () => new AbortController().signal;
const original = {
  transfers: [{ sourceAccountId: 'A', destinationAccountId: 'B', amountCents: 400000 }],
  alternativeDestinationAccountId: 'B',
};
beforeEach(async () => {
  db = await createTestDatabaseSchema();
  await seedSyntheticDatabase(db.client);
  service = createServices(db.client);
  server = createApp(service).listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Address');
  const base = `http://127.0.0.1:${address.port}`;
  const realFetch = globalThis.fetch;
  vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) =>
    realFetch(typeof input === 'string' && input.startsWith('/api/') ? base + input : input, init),
  );
});
afterEach(async () => {
  vi.restoreAllMocks();
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
  await db.cleanup();
});
async function revise(account: string, amount: number) {
  const p = await service.portfolio();
  const revision = p.obligationRevisions.find(
    (r) => r.obligationId === `bill-${account.toLowerCase()}`,
  )!;
  const pending = await service.submit({
    expectedSnapshotVersion: p.snapshot.version,
    sourceType: 'MANUAL_NOTE',
    sourceReference: 'M4b isolated fixture',
    originalText: 'Synthetic revised outstanding balance',
    observedAt: '2026-11-30T12:00:00Z',
    observation: {
      candidateObligationId: revision.obligationId,
      comparedRevisionId: revision.currentRevisionId,
      amountCents: amount,
      amountMeaning: 'OUTSTANDING_BALANCE',
      currency: 'USD',
      dueDate: '2026-12-01',
      excerpt: null,
      ambiguities: [],
    },
  });
  return {
    pending,
    confirm: () =>
      service.review(pending.evidence.id, {
        action: 'CONFIRM',
        expectedSnapshotVersion: pending.snapshotVersion,
        expectedRevisionId: revision.currentRevisionId,
        reason: 'Controlled synthetic fixture',
        correction: {
          obligationId: revision.obligationId,
          currency: 'USD',
          amountMeaning: 'OUTSTANDING_BALANCE',
          outstandingAmountCents: amount,
          dueDate: '2026-12-01',
        },
      }),
  };
}
function storage() {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => {
      data.set(k, v);
    },
    removeItem: (k: string) => {
      data.delete(k);
    },
  };
}
test('frontend client → Express → PostgreSQL: initial, pending, revised and selected alternatives', async () => {
  const initial = await evaluateDecision(original, signal());
  expect(initial.results.original).toMatchObject({ selectionEligibility: 'ELIGIBLE' });
  const revision = await revise('A', 1000000);
  const pending = await evaluateDecision(original, signal());
  expect(pending.results.original).toMatchObject({
    evidence: 'UNRESOLVED_MATERIAL_EVIDENCE',
    selectionEligibility: 'BLOCKED',
  });
  await expect(
    selectDecision(
      pending.id,
      {
        planId: pending.results.plans[0]!.id,
        expectedSnapshotVersion: pending.snapshotVersion,
        acknowledgements: { residualPortfolioGaps: false },
      },
      'pending',
      signal(),
    ),
  ).rejects.toMatchObject({ code: 'PLAN_UNSELECTABLE', status: 422 });
  await revision.confirm();
  const before = await fetchPortfolio(signal());
  const store = createDecisionStore(storage());
  await store.evaluate(original);
  const d = store.getSnapshot().decision!;
  expect(d.results.original).toMatchObject({
    postTransfer: { totalObligationShortfallCents: 200000 },
    exposureChanges: { newlyExposed: { totalAmountCents: 1500000 } },
  });
  if (!d.results.alternatives?.valid) throw new Error('Alternatives');
  const c = d.results.alternatives.candidates[0]!;
  expect(c.transfers).toEqual([
    { sourceAccountId: 'A', destinationAccountId: 'B', amountCents: 200000 },
    { sourceAccountId: 'C', destinationAccountId: 'B', amountCents: 200000 },
  ]);
  await store.select(storedPlan(d, c.transfers, 'ALTERNATIVE')!.id, false);
  expect(store.getSnapshot().selection?.simulated).toBe(true);
  expect((await fetchPortfolio(signal())).snapshot).toEqual(before.snapshot);
  expect(await db.client.decisionSelection.count()).toBe(1);
  expect((await fetchDecision(initial.id, signal())).current.stale).toBe(true);
});
test('restricted isolated fixture preserves exclusion, residual acknowledgement and frontend selection', async () => {
  await (await revise('A', 1800000)).confirm();
  await (await revise('B', 1000000)).confirm();
  await (await revise('C', 900000)).confirm();
  await db.sql.query(`BEGIN; SELECT id FROM "Business" WHERE id='business-demo' FOR UPDATE;
 UPDATE "Account" SET "settledBalanceCents"=CASE id WHEN 'A' THEN 2000000 WHEN 'B' THEN 400000 ELSE 1400000 END;
 UPDATE "Account" SET "outgoingTransfersAllowed"=false WHERE id='C';
 UPDATE "Business" SET "snapshotVersion"="snapshotVersion"+1 WHERE id='business-demo'; COMMIT;`);
  const store = createDecisionStore(storage());
  await store.evaluate({ transfers: [], alternativeDestinationAccountId: 'B' });
  const d = store.getSnapshot().decision!;
  expect(d.results.alternatives).toMatchObject({
    status: 'PARTIAL_PLAN',
    maximumFundableCents: 200000,
    residualTargetGapCents: 400000,
  });
  if (!d.results.alternatives?.valid) throw new Error('Alternatives');
  const candidate = d.results.alternatives.candidates[0]!;
  const id = storedPlan(d, candidate.transfers, 'ALTERNATIVE')!.id;
  await store.select(id, false);
  expect(store.getSnapshot().error?.code).toBe('RESIDUAL_GAPS_ACKNOWLEDGEMENT_REQUIRED');
  expect(await db.client.decisionSelection.count()).toBe(0);
  await store.select(id, true);
  expect(store.getSnapshot().selection?.acknowledgements.residualPortfolioGaps).toBe(true);
  expect(await db.client.decisionSelection.count()).toBe(1);
});
test('lost real selection response recovers the identical request after snapshot becomes stale', async () => {
  const api = {
    evaluate: evaluateDecision,
    detail: fetchDecision,
    select: async (...args: Parameters<typeof selectDecision>) => {
      await selectDecision(...args);
      throw new Error('lost response');
    },
  };
  const saved = storage();
  const store = createDecisionStore(saved, api, () => 'lost-real-response');
  await store.evaluate(original);
  const d = store.getSnapshot().decision!;
  await store.select(d.results.plans[0]!.id, false);
  expect(store.getSnapshot().uncertain).toBe(true);
  await revise('A', 1000000);
  const recovered = createDecisionStore(saved);
  await recovered.recover();
  expect(recovered.getSnapshot().selection?.simulated).toBe(true);
  expect(recovered.getSnapshot().uncertain).toBe(false);
  expect(await db.client.decisionSelection.count()).toBe(1);
});

test.each([false, true])(
  'same-plan/different-key recovery reconciles existing HTTP/PostgreSQL record (acknowledgement %s)',
  async (otherAcknowledgement) => {
    const saved = storage();
    const originalKey = vi.fn(() => 'original-uncertain-key');
    const dispatch = vi
      .fn<typeof selectDecision>()
      // The first request never reaches the server; its caller cannot know that.
      .mockRejectedValueOnce(new Error('Network response unavailable'))
      .mockImplementation(selectDecision);
    const api = { evaluate: evaluateDecision, detail: fetchDecision, select: dispatch };
    const store = createDecisionStore(saved, api, originalKey);
    await store.evaluate(original);
    const d = store.getSnapshot().decision!;
    const before = (await fetchPortfolio(signal())).snapshot;
    await store.select(d.results.plans[0]!.id, false);
    expect(store.getSnapshot().uncertain).toBe(true);
    const originalAttempt = store.getSnapshot().attempt!;
    const otherRequest = {
      ...originalAttempt.request,
      acknowledgements: { residualPortfolioGaps: otherAcknowledgement },
    };
    const existing = await selectDecision(d.id, otherRequest, 'another-client-key', signal());
    const recovered = createDecisionStore(saved, api, originalKey);
    await recovered.recover();
    expect(recovered.getSnapshot()).toMatchObject({
      selection: existing,
      selectionOrigin: 'EXISTING',
      uncertain: false,
      attempt: null,
      error: { code: 'DECISION_ALREADY_SELECTED' },
    });
    if (otherAcknowledgement) {
      expect(dispatch).toHaveBeenCalledTimes(1); // Conflicting payload: no replay dispatch.
    } else {
      expect(dispatch).toHaveBeenCalledTimes(2);
      expect(dispatch.mock.calls[1]?.slice(0, 3)).toEqual(dispatch.mock.calls[0]?.slice(0, 3));
      expect(recovered.getSnapshot().error).toMatchObject({
        status: 409,
        correlationId: expect.any(String),
      });
    }
    expect(originalKey).toHaveBeenCalledTimes(1);
    expect(saved.getItem('funding-guard-selection-attempt-v1')).toBeNull();
    expect((await fetchDecision(d.id, signal())).selection).toEqual(existing);
    expect(await db.client.decisionSelection.count()).toBe(1);
    expect(await db.client.decisionSelection.findFirst()).toMatchObject({
      idempotencyKey: 'another-client-key',
    });
    expect((await fetchPortfolio(signal())).snapshot).toEqual(before);
  },
);

test('M4c manual evidence → explicit review → reassessment → simulated selection and history', async () => {
  const { createWorkspace } = await import('../src/evidence/workspace');
  const { fetchEvidence, fetchDecisionHistory } = await import('../src/api/evidence');
  const { evidenceRequest } = await import('./evidence.fixture');
  const { reviewInput } = await import('../src/evidence/forms');
  const workspace = createWorkspace(storage());
  await workspace.decisions.evaluate(original);
  const initial = workspace.decisions.getSnapshot().decision!;
  await workspace.evidence.dispatch({ kind: 'SUBMIT', request: evidenceRequest });
  const pending = workspace.evidence.getSnapshot().record!;
  expect(pending.status).toBe('PENDING_REVIEW');
  expect(workspace.decisions.getSnapshot().decision).toBeNull();
  const afterSubmission = await fetchPortfolio(signal());
  expect(
    afterSubmission.snapshot.obligations.find((o) => o.id === 'bill-a')?.outstandingAmountCents,
  ).toBe(800000);
  await workspace.decisions.evaluate(original);
  expect(workspace.decisions.getSnapshot().decision?.results.original).toMatchObject({
    selectionEligibility: 'BLOCKED',
    evidence: 'UNRESOLVED_MATERIAL_EVIDENCE',
  });
  const request = reviewInput(
    'CONFIRM',
    {
      obligationId: 'bill-a',
      amount: '10000',
      dueDate: '2026-12-01',
      reason: 'Manually verified replacement outstanding USD',
      verified: true,
    },
    pending,
    afterSubmission,
  );
  await workspace.evidence.dispatch({ kind: 'REVIEW', id: pending.id, request });
  expect(workspace.evidence.getSnapshot().record).toMatchObject({
    status: 'CONFIRMED',
    humanCorrections: request,
    resultingRevisionId: expect.any(String),
  });
  expect(workspace.decisions.getSnapshot().decision).toBeNull();
  const afterReview = await fetchPortfolio(signal());
  expect(afterReview.snapshot.version).toBe(3);
  expect(
    afterReview.obligationRevisions.find((r) => r.obligationId === 'bill-a')?.currentRevisionId,
  ).not.toBe('bill-a-revision-1');
  await workspace.decisions.evaluate(original);
  const revised = workspace.decisions.getSnapshot().decision!;
  expect(revised.results.original).toMatchObject({
    postTransfer: { totalObligationShortfallCents: 200000 },
    exposureChanges: { newlyExposed: { totalAmountCents: 1500000 } },
  });
  if (!revised.results.alternatives?.valid) throw new Error('Alternative');
  const candidate = revised.results.alternatives.candidates[0]!;
  expect(candidate.transfers.map((t) => t.amountCents)).toEqual([200000, 200000]);
  await workspace.decisions.select(
    storedPlan(revised, candidate.transfers, 'ALTERNATIVE')!.id,
    false,
  );
  expect(workspace.decisions.getSnapshot().selection?.simulated).toBe(true);
  expect((await fetchPortfolio(signal())).snapshot).toEqual(afterReview.snapshot);
  const page = await fetchDecisionHistory(null, signal(), 1);
  expect(page.items).toHaveLength(1);
  expect(page.next).not.toBeNull();
  expect(page.items[0]?.selection?.id).toBe(workspace.decisions.getSnapshot().selection?.id);
  const older = await fetchDecisionHistory(page.next, signal(), 1);
  expect(older.items[0]?.current.stale).toBe(true);
  expect(
    (await fetchDecision(initial.id, signal())).decision.inputs.snapshot.obligations.find(
      (o) => o.id === 'bill-a',
    )?.outstandingAmountCents,
  ).toBe(800000);
  expect((await fetchEvidence(null, signal())).items[0]?.originalText).toBe(
    evidenceRequest.originalText,
  );
  expect(await db.client.obligationRevision.count()).toBe(4);
});

test('M4c dismissal preserves source, advances version, and leaves outstanding and mandatory facts unchanged', async () => {
  const { createEvidenceMutationStore } = await import('../src/evidence/store');
  const { evidenceRequest } = await import('./evidence.fixture');
  const { reviewInput } = await import('../src/evidence/forms');
  const before = await fetchPortfolio(signal()),
    earlier = await evaluateDecision(original, signal());
  const store = createEvidenceMutationStore(storage());
  await store.dispatch({ kind: 'SUBMIT', request: evidenceRequest });
  const evidence = store.getSnapshot().record!;
  const current = await fetchPortfolio(signal());
  await store.dispatch({
    kind: 'REVIEW',
    id: evidence.id,
    request: reviewInput(
      'DISMISS',
      {
        obligationId: '',
        amount: '',
        dueDate: '',
        reason: 'Supplier clarified source was not a revised bill',
        verified: false,
      },
      evidence,
      current,
    ),
  });
  expect(store.getSnapshot().record).toMatchObject({
    status: 'DISMISSED',
    originalText: evidenceRequest.originalText,
    resultingRevisionId: null,
  });
  const after = await fetchPortfolio(signal());
  expect(after.snapshot.version).toBe(3);
  expect(after.snapshot.obligations).toEqual(before.snapshot.obligations);
  expect(after.obligationRevisions).toEqual(before.obligationRevisions);
  expect((await fetchDecision(earlier.id, signal())).current.stale).toBe(true);
});

test('M4c invoice total with payment does not replace verified outstanding balance', async () => {
  const { createEvidenceMutationStore } = await import('../src/evidence/store');
  const { evidenceRequest } = await import('./evidence.fixture');
  const store = createEvidenceMutationStore(storage());
  await store.dispatch({
    kind: 'SUBMIT',
    request: {
      ...evidenceRequest,
      originalText: 'Invoice total USD 10000; USD 2000 already paid.',
      observation: {
        ...evidenceRequest.observation,
        amountMeaning: 'INVOICE_TOTAL',
        excerpt: 'USD 10000',
        ambiguities: ['Payment already made: USD 2000. Verify outstanding balance explicitly.'],
      },
    },
  });
  expect(store.getSnapshot().record?.observation.amountMeaning).toBe('INVOICE_TOTAL');
  expect(
    (await fetchPortfolio(signal())).snapshot.obligations.find((o) => o.id === 'bill-a')
      ?.outstandingAmountCents,
  ).toBe(800000);
  expect(await db.client.obligationRevision.count()).toBe(3);
});

test('M4c lost submission and review responses reconcile without a second mutation request', async () => {
  const { createEvidenceMutationStore } = await import('../src/evidence/store');
  const { evidenceRequest, reviewRequest } = await import('./evidence.fixture');
  const api = await import('../src/api/evidence');
  const saved = storage();
  const submit = vi.fn<typeof api.submitEvidence>(async (...args) => {
    await api.submitEvidence(...args);
    throw new Error('response lost');
  });
  const store = createEvidenceMutationStore(saved, {
    submit,
    review: api.reviewEvidence,
    portfolio: fetchPortfolio,
    list: api.fetchEvidence,
  });
  await store.dispatch({ kind: 'SUBMIT', request: evidenceRequest });
  expect(store.getSnapshot().uncertain).toBe(true);
  await store.reconcile();
  expect(store.getSnapshot().uncertain).toBe(true);
  const candidates = store.getSnapshot().reconciliation!.items;
  expect(candidates).toHaveLength(1);
  expect(store.adoptSubmission(candidates[0]!.id, true)).toBe(true);
  expect(submit).toHaveBeenCalledTimes(1);
  expect(await db.client.evidence.count()).toBe(1);
  const review = vi.fn<typeof api.reviewEvidence>(async (...args) => {
    await api.reviewEvidence(...args);
    throw new Error('review response lost');
  });
  const reviewStore = createEvidenceMutationStore(saved, {
    submit: api.submitEvidence,
    review,
    portfolio: fetchPortfolio,
    list: api.fetchEvidence,
  });
  await reviewStore.dispatch({ kind: 'REVIEW', id: candidates[0]!.id, request: reviewRequest });
  expect(reviewStore.getSnapshot().uncertain).toBe(true);
  const reloaded = createEvidenceMutationStore(saved, {
    submit: api.submitEvidence,
    review,
    portfolio: fetchPortfolio,
    list: api.fetchEvidence,
  });
  await reloaded.reconcile();
  expect(reloaded.getSnapshot()).toMatchObject({
    uncertain: false,
    outcome: 'EXISTING',
    record: { status: 'CONFIRMED', resultingRevisionId: expect.any(String) },
  });
  expect(review).toHaveBeenCalledTimes(1);
  expect(await db.client.obligationRevision.count()).toBe(4);
});

test('M4c stale snapshot and compared revision require explicit reconsideration; dismissal remains safe', async () => {
  const { createEvidenceMutationStore } = await import('../src/evidence/store');
  const { evidenceRequest, reviewRequest } = await import('./evidence.fixture');
  const api = await import('../src/api/evidence');
  const e1 = await api.submitEvidence(evidenceRequest, signal());
  const e2 = await api.submitEvidence(
    { ...evidenceRequest, expectedSnapshotVersion: 2, sourceReference: 'second source' },
    signal(),
  );
  const store = createEvidenceMutationStore(storage());
  await store.dispatch({ kind: 'REVIEW', id: e1.evidence.id, request: reviewRequest });
  expect(store.getSnapshot().error?.code).toBe('STALE_SNAPSHOT');
  await api.reviewEvidence(
    e2.evidence.id,
    { ...reviewRequest, expectedSnapshotVersion: 3 },
    signal(),
  );
  const current = await fetchPortfolio(signal()),
    revision = current.obligationRevisions.find(
      (r) => r.obligationId === 'bill-a',
    )!.currentRevisionId;
  await store.dispatch({
    kind: 'REVIEW',
    id: e1.evidence.id,
    request: { ...reviewRequest, expectedSnapshotVersion: 4, expectedRevisionId: revision },
  });
  expect(store.getSnapshot().error?.code).toBe('STALE_REVISION');
  await store.dispatch({
    kind: 'REVIEW',
    id: e1.evidence.id,
    request: {
      action: 'DISMISS',
      expectedSnapshotVersion: 4,
      expectedRevisionId: revision,
      reason: 'Compared revision superseded; retain source and inspect current facts',
    },
  });
  expect(store.getSnapshot().record?.status).toBe('DISMISSED');
  expect((await fetchPortfolio(signal())).snapshot.version).toBe(5);
});

test('lost offline extraction response through HTTP is adopted by read-only recovery once', async () => {
  const { submitExtraction } = await import('../../api/src/application/extraction.js');
  const { fixtureProvider, kitchenSource } =
    await import('../../api/src/application/extraction-provider.js');
  const { createEvidenceMutationStore } = await import('../src/evidence/store');
  const api = await import('../src/api/evidence');
  service.extract = (input) => submitExtraction(db.client, 'business-demo', input, fixtureProvider);
  const saved = storage();
  const extract = vi.fn<typeof api.extractEvidence>(async (...args) => {
    await api.extractEvidence(...args);
    throw new Error('Lost response after commit');
  });
  const request = {
    expectedSnapshotVersion: 1,
    expectedProvider: 'MOCK',
    sourceType: 'SUPPLIER_EMAIL',
    sourceReference: 'recovery fixture',
    originalText: kitchenSource,
    observedAt: '2026-11-26T12:00:00Z',
  } as const;
  const store = createEvidenceMutationStore(saved, {
    extract,
    submit: api.submitEvidence,
    review: api.reviewEvidence,
    portfolio: fetchPortfolio,
    list: api.fetchEvidence,
  });
  const pending = store.dispatch({ kind: 'EXTRACT', request });
  expect(await store.dispatch({ kind: 'EXTRACT', request })).toBe(false);
  await pending;
  const recovered = createEvidenceMutationStore(saved);
  expect(recovered.getSnapshot()).toMatchObject({
    uncertain: true,
    intent: { kind: 'EXTRACT', request },
  });
  await recovered.reconcile();
  const item = recovered.getSnapshot().reconciliation!.items[0]!;
  expect(item.extraction?.metadata.outcome).toBe('EXTRACTED');
  expect(recovered.adoptSubmission(item.id, false)).toBe(false);
  expect(recovered.adoptSubmission(item.id, true)).toBe(true);
  expect(recovered.getSnapshot().outcome).toBe('EXISTING');
  expect(extract).toHaveBeenCalledTimes(1);
  expect(await db.client.evidence.count()).toBe(1);
  expect(await db.client.obligationRevision.count()).toBe(3);
});

test('financial intelligence through the frontend client reconciles Kitchen and rejects a stale snapshot', async () => {
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { comparisonOptions, fetchIntelligence } = await import('../src/api/intelligence');
  const { IntelligenceContent } = await import('../src/decisions/Intelligence');
  const revision = await revise('A', 1000000);
  await revision.confirm();
  const decision = await evaluateDecision(original, signal());
  const response = await fetchIntelligence(decision, comparisonOptions(decision)[0]!.id, signal());
  const html = renderToStaticMarkup(
    createElement(IntelligenceContent, {
      decision,
      response: {
        ...response,
        sections: response.sections.filter((c) => c.kind !== 'DEPENDENCIES'),
      },
    }),
  );
  expect(response.origin).toBe('DETERMINISTIC');
  expect(html).toContain('Both plans close the $4,000.00 gap for Bathroom renovation');
  expect(html).toContain('Account obligation shortfall $0.00 → $2,000.00');
  expect(html).toContain('$15,000.00');
  expect(html).toContain('is a prerequisite for');
  expect(html).toContain('Warnings and constraints');
  expect(html).not.toContain('Record simulated');
  expect(await db.client.decisionSelection.count()).toBe(0);
  await revise('B', 750000);
  await expect(
    fetchIntelligence(decision, comparisonOptions(decision)[0]!.id, signal()),
  ).rejects.toMatchObject({ status: 409, code: 'STALE_SNAPSHOT' });
});

test('V2 narrative through React client, Express and PostgreSQL retains financial facts and stale safeguards', async () => {
  const { comparisonOptions, fetchNarrative } = await import('../src/api/intelligence');
  const { IntelligenceContent } = await import('../src/decisions/Intelligence');
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  await (await revise('A', 1000000)).confirm();
  const d = await evaluateDecision(original, signal());
  const comparison = comparisonOptions(d)[0]!.id;
  const baseline = await fetchNarrative(d, comparison, 'BASELINE', signal());
  expect(baseline).toMatchObject({
    origin: 'DETERMINISTIC',
    fallbackReason: null,
    narrative: { emphasis: 'OBLIGATION_SHORTFALL' },
  });
  const html = renderToStaticMarkup(
    createElement(IntelligenceContent, { decision: d, response: baseline }),
  );
  expect(html).toContain('The proposal introduces an obligation shortfall');
  expect(html).toContain('Both plans close the $4,000.00 gap for Bathroom renovation');
  expect(html).toContain('Recorded links supporting this proposal impact');
  expect(html).toContain('$15,000.00');
  expect(html).not.toContain('Record simulated');
  const fallback = await fetchNarrative(d, comparison, 'EXPLAIN', signal());
  expect(fallback).toMatchObject({
    origin: 'DETERMINISTIC',
    fallbackReason: 'PROVIDER_DISABLED',
    narrative: baseline.narrative,
    facts: baseline.facts,
  });
  expect(await db.client.decisionSelection.count()).toBe(0);
  await revise('B', 750000);
  await expect(fetchNarrative(d, comparison, 'BASELINE', signal())).rejects.toMatchObject({
    status: 409,
    code: 'STALE_SNAPSHOT',
  });
});
