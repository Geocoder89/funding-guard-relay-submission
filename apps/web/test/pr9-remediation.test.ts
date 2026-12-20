import { expect, test, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { EvaluationRequest, DecisionDetail } from '@funding-guard/contracts';
import { initialProposal, proposal } from '../src/decisions/proposal';
import { Decisions } from '../src/decisions/Decisions';
import { createDecisionStore } from '../src/decisions/store';
import {
  adoptionControls,
  chooseAdoption,
  acknowledgeAdoption,
} from '../src/evidence/adoption-controls';
import type { EvidenceIntent } from '../src/evidence/store';
import { createEvidenceMutationStore } from '../src/evidence/store';
import { createDetailStore } from '../src/history/store';
import { ApiError } from '../src/api/client';
import { evidenceRequest, evidenceFixture, memoryStorage } from './evidence.fixture';
import { portfolioFixture } from './portfolio.fixture';
import { decisionFixture } from './decision.fixture';

const request = (destination: string | null): EvaluationRequest => ({
  transfers: [
    { sourceAccountId: 'C', destinationAccountId: 'B', amountCents: 1 },
    { sourceAccountId: 'A', destinationAccountId: 'B', amountCents: Number.MAX_SAFE_INTEGER },
    { sourceAccountId: 'C', destinationAccountId: 'B', amountCents: 120 },
  ],
  alternativeDestinationAccountId: destination,
});
test('historical null alternative destination stays empty despite prior portfolio context', () => {
  const saved = request(null),
    before = structuredClone(saved);
  const initial = initialProposal(saved, 'B');
  expect(initial.destination).toBe('');
  expect(proposal(initial.rows, initial.destination, ['A', 'B', 'C'])).toEqual(saved);
  expect(saved).toEqual(before);
});
test('explicit historical destination wins over a different workspace context', () => {
  const saved = request('B');
  const initial = initialProposal(saved, 'C');
  expect(initial.destination).toBe('B');
  expect(proposal(initial.rows, initial.destination, ['A', 'B', 'C'])).toEqual(saved);
});
test('portfolio-context initialization is retained when there is no historical request', () => {
  expect(initialProposal(undefined, 'B')).toEqual({
    rows: [{ sourceAccountId: '', destinationAccountId: '', amount: '' }],
    destination: 'B',
  });
  expect(initialProposal(undefined, '').destination).toBe('');
});
test('alternatives-only historical requests retain empty transfer rows', () => {
  const saved = { transfers: [], alternativeDestinationAccountId: 'C' };
  const initial = initialProposal(saved, 'B');
  expect(proposal(initial.rows, initial.destination, ['A', 'B', 'C'])).toEqual(saved);
});
test('rendering reassessment does not evaluate or select a plan', () => {
  const store = createDecisionStore();
  const evaluate = vi.spyOn(store, 'evaluate'),
    select = vi.spyOn(store, 'select');
  renderToStaticMarkup(
    createElement(Decisions, {
      store,
      destination: 'B',
      initialRequest: request(null),
      onEvidence: () => undefined,
    }),
  );
  expect(evaluate).not.toHaveBeenCalled();
  expect(select).not.toHaveBeenCalled();
  expect(store.getSnapshot().decision).toBeNull();
});
const intent = (): EvidenceIntent => ({
  kind: 'SUBMIT',
  request: structuredClone(evidenceRequest),
});
function acknowledged(first: EvidenceIntent) {
  return acknowledgeAdoption(
    chooseAdoption(adoptionControls(null, first), first, 'evidence-1'),
    first,
    true,
  );
}
test('a new uncertain intent resets choice and acknowledgement even for identical payloads', () => {
  const first = intent(),
    second = intent();
  expect(first).toEqual(second);
  const previous = acknowledged(first);
  expect(previous.acknowledged).toBe(true);
  expect(adoptionControls(previous, second)).toEqual({
    intent: second,
    chosen: '',
    acknowledged: false,
  });
});
test('completion clears controls before a later submission can reuse the same evidence record', () => {
  const first = intent();
  const completed = adoptionControls(acknowledged(first), null);
  expect(completed).toEqual({ intent: null, chosen: '', acknowledged: false });
  const later = adoptionControls(completed, first);
  expect(later.chosen).toBe('');
  expect(later.acknowledged).toBe(false);
});
test('changing the chosen record resets acknowledgement and choosing alone never adopts', () => {
  const first = intent();
  const changed = chooseAdoption(acknowledged(first), first, 'different-record');
  expect(changed).toMatchObject({ chosen: 'different-record', acknowledged: false });
  expect(acknowledgeAdoption(adoptionControls(null, first), first, true).acknowledged).toBe(false);
});
test('read-only reconciliation within the same intent preserves its deliberate choice', () => {
  const first = intent(),
    previous = acknowledged(first);
  expect(adoptionControls(previous, first)).toBe(previous);
});
test('successive uncertain submissions matching the same record require a fresh choice and acknowledgement', async () => {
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
        status: 'PENDING_REVIEW',
        material: true,
      },
    ],
  };
  const api = {
    submit: vi.fn(async () => {
      throw new ApiError('NETWORK_ERROR');
    }),
    review: vi.fn(async () => {
      throw new Error('No review expected');
    }),
    portfolio: vi.fn(async () => p),
    list: vi.fn(async () => ({ items: [record], next: null })),
  };
  const store = createEvidenceMutationStore(memoryStorage(), api);
  await store.dispatch(intent());
  const first = store.getSnapshot().intent!;
  await store.reconcile();
  let controls = acknowledged(first);
  expect(store.adoptSubmission(controls.chosen, controls.acknowledged)).toBe(true);
  controls = adoptionControls(controls, store.getSnapshot().intent);
  expect(controls).toMatchObject({ chosen: '', acknowledged: false });
  await store.dispatch({
    kind: 'SUBMIT',
    request: { ...evidenceRequest, expectedSnapshotVersion: 2 },
  });
  const second = store.getSnapshot().intent!;
  await store.reconcile();
  controls = adoptionControls(controls, second);
  expect(store.adoptSubmission(controls.chosen, controls.acknowledged)).toBe(false);
  controls = chooseAdoption(controls, second, record.id);
  expect(store.adoptSubmission(controls.chosen, controls.acknowledged)).toBe(false);
  controls = acknowledgeAdoption(controls, second, true);
  expect(store.adoptSubmission(controls.chosen, controls.acknowledged)).toBe(false); // Version guard is unchanged.
  expect(store.getSnapshot().uncertain).toBe(true);
  p.snapshot = { ...p.snapshot, version: 3 };
  await store.reconcile();
  expect(store.adoptSubmission(controls.chosen, controls.acknowledged)).toBe(true);
  expect(api.submit).toHaveBeenCalledTimes(2); // One dispatch per explicit intent; no retries.
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((r, j) => {
    resolve = r;
    reject = j;
  });
  return { promise, resolve, reject };
}
const detail = (): DecisionDetail => ({
  decision: decisionFixture(),
  selection: null,
  current: { snapshotVersion: 1, stale: false },
});
test('history refresh/invalidation clears in-flight detail loading and ignores late success', async () => {
  const pending = deferred<DecisionDetail>();
  const store = createDetailStore(async () => pending.promise);
  const reading = store.open('old');
  expect(store.getSnapshot().busy).toBe(true);
  store.clear();
  expect(store.getSnapshot()).toEqual({ detail: null, id: null, busy: false, error: null });
  pending.resolve(detail());
  await reading;
  expect(store.getSnapshot()).toEqual({ detail: null, id: null, busy: false, error: null });
});
test('history clear resets prior errors and late failed reads cannot restore them', async () => {
  const pending = deferred<DecisionDetail>();
  const load = vi
    .fn<(id: string, signal: AbortSignal) => Promise<DecisionDetail>>()
    .mockRejectedValueOnce(new ApiError('NETWORK_ERROR'))
    .mockReturnValueOnce(pending.promise);
  const store = createDetailStore(load);
  await store.open('failed');
  expect(store.getSnapshot().error?.code).toBe('NETWORK_ERROR');
  const reading = store.open('pending');
  store.clear();
  pending.reject(new ApiError('DATABASE_UNAVAILABLE', 503));
  await reading;
  expect(store.getSnapshot()).toEqual({ detail: null, id: null, busy: false, error: null });
});
test('superseded detail results cannot overwrite the newly opened record', async () => {
  const pending = deferred<DecisionDetail>(),
    newer = detail();
  const load = vi
    .fn<(id: string, signal: AbortSignal) => Promise<DecisionDetail>>()
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValueOnce(newer);
  const store = createDetailStore(load);
  const old = store.open('old');
  await store.open('new');
  pending.resolve({ ...detail(), current: { snapshotVersion: 2, stale: true } });
  await old;
  expect(store.getSnapshot()).toMatchObject({ detail: newer, id: 'new', busy: false, error: null });
});
