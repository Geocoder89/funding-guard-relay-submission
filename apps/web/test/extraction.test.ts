import { expect, test, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ExtractionRequest, EvidenceResponse } from '@funding-guard/contracts';
import { createEvidenceMutationStore } from '../src/evidence/store';
import { ApiError } from '../src/api/client';
import { isEvidence, sameObservation } from '../src/api/evidence';
import { EvidenceRecord, ReviewForm } from '../src/evidence/Evidence';
import { evidenceFixture, memoryStorage, evidenceRequest } from './evidence.fixture';
import { portfolioFixture } from './portfolio.fixture';
const request: ExtractionRequest = {
  expectedProvider: 'MOCK',
  expectedSnapshotVersion: 1,
  sourceType: evidenceRequest.sourceType,
  originalText: evidenceRequest.originalText,
  sourceReference: evidenceRequest.sourceReference,
  observedAt: evidenceRequest.observedAt,
};
function record(): EvidenceResponse {
  return {
    ...evidenceFixture(),
    extraction: {
      rawOutput: '<script>synthetic</script>',
      metadata: {
        origin: 'MOCK',
        model: null,
        schemaVersion: 'observation-v1',
        promptVersion: 'source-report-v1',
        startedAt: '2026-12-02T12:00:00Z',
        finishedAt: '2026-12-02T12:00:00Z',
        latencyMs: 1,
        inputTokens: null,
        outputTokens: null,
        expectedSnapshotVersion: 1,
        outcome: 'INVALID_OUTPUT',
        findings: ['INVALID_OUTPUT_SHAPE'],
        validated: null,
      },
    },
    matchedObligationId: null,
    comparedRevisionId: null,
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
}
test('offline provenance and correction controls safely render source and escaped output', () => {
  const item = record();
  expect(isEvidence(item)).toBe(true);
  expect(isEvidence({ ...item, material: false })).toBe(false);
  expect(isEvidence({ ...item, extraction: {} })).toBe(false);
  const portfolio = portfolioFixture();
  const html = renderToStaticMarkup(createElement(EvidenceRecord, { evidence: item, portfolio }));
  expect(html).toContain('Offline mock provider');
  expect(html).toContain('Stored provider origin</dt><dd>Offline mock');
  expect(html).toContain('Extraction outcome</dt><dd>Extraction output rejected');
  expect(html).toContain('Provider-reported serving model</dt><dd>Unavailable');
  expect(html).toContain('INVALID_OUTPUT_SHAPE');
  expect(html).toContain('&lt;script&gt;');
  const form = renderToStaticMarkup(
    createElement(ReviewForm, {
      evidence: item,
      portfolio,
      store: createEvidenceMutationStore(),
      disabled: false,
    }),
  );
  expect(form).not.toContain('checked=""');
  expect(form).toContain('value=""');
});
test('AI recovery matches provider, source, timestamp and captured version; rejects manual records', () => {
  const ai = record();
  expect(sameObservation(ai, request)).toBe(true);
  expect(sameObservation(ai, evidenceRequest)).toBe(false);
  expect(sameObservation(evidenceFixture(), request)).toBe(false);
  expect(sameObservation(ai, { ...request, expectedSnapshotVersion: 2 })).toBe(false);
  expect(sameObservation(ai, { ...request, expectedProvider: 'BEDROCK' })).toBe(false);
});
test('duplicate extraction is blocked; reloaded uncertainty reconciles by read and explicit adoption only', async () => {
  const saved = memoryStorage(),
    item = record(),
    p = portfolioFixture();
  p.snapshot = {
    ...p.snapshot,
    evidence: [
      {
        id: item.id,
        businessId: p.snapshot.businessId,
        status: 'PENDING_REVIEW',
        material: true,
        matchedObligationId: null,
      },
    ],
  };
  const api = {
    extract: vi.fn(async () => {
      throw new ApiError('NETWORK_ERROR');
    }),
    submit: vi.fn(),
    review: vi.fn(),
    list: vi.fn(async () => ({ items: [item], next: null })),
    portfolio: vi.fn(async () => p),
  };
  const store = createEvidenceMutationStore(saved, api);
  const dispatch = store.dispatch({ kind: 'EXTRACT', request });
  expect(await store.dispatch({ kind: 'EXTRACT', request })).toBe(false);
  await dispatch;
  const restored = createEvidenceMutationStore(saved, api);
  expect(restored.getSnapshot()).toMatchObject({
    uncertain: true,
    intent: { kind: 'EXTRACT', request },
  });
  await restored.reconcile();
  expect(restored.adoptSubmission(item.id, true)).toBe(false);
  p.snapshot = { ...p.snapshot, version: 2 };
  await restored.reconcile();
  expect(restored.adoptSubmission(item.id, false)).toBe(false);
  expect(restored.adoptSubmission(item.id, true)).toBe(true);
  expect(restored.getSnapshot().outcome).toBe('EXISTING');
  expect(api.extract).toHaveBeenCalledTimes(1);
  expect(api.submit).not.toHaveBeenCalled();
});
test('stale extraction source survives navigation and reload without redispatch', async () => {
  const saved = memoryStorage();
  const extract = vi.fn(async () => {
    throw new ApiError('STALE_SNAPSHOT', 409, 'test-ref');
  });
  const store = createEvidenceMutationStore(saved, {
    extract,
    submit: vi.fn(),
    review: vi.fn(),
    list: vi.fn(),
    portfolio: vi.fn(),
  });
  await store.dispatch({ kind: 'EXTRACT', request });
  expect(store.getSnapshot()).toMatchObject({
    uncertain: false,
    intent: null,
    rejectedExtraction: request,
    error: { correlationId: 'test-ref' },
  });
  expect(createEvidenceMutationStore(saved).getSnapshot().rejectedExtraction).toEqual(request);
  expect(extract).toHaveBeenCalledTimes(1);
});

test.each([
  [503, 'EXTRACTION_DEADLINE', false],
  [503, 'DATABASE_UNAVAILABLE', true],
  [503, 'UNKNOWN_FAILURE', true],
  [504, 'EXTRACTION_DEADLINE', true],
] as const)('extract recovery for %i %s', async (status, code, uncertain) => {
  const saved = memoryStorage();
  const extract = vi.fn(async () => {
    throw new ApiError(code, status, 'deadline-ref');
  });
  const submit = vi.fn(async () => ({ evidence: evidenceFixture(), snapshotVersion: 2 }));
  const store = createEvidenceMutationStore(saved, {
    submit,
    extract,
    review: vi.fn(),
    list: vi.fn(),
    portfolio: vi.fn(),
  });
  await store.dispatch({ kind: 'EXTRACT', request });
  expect(store.getSnapshot()).toMatchObject({
    uncertain,
    error: { code, correlationId: 'deadline-ref' },
  });
  const restored = createEvidenceMutationStore(saved, {
    submit,
    extract,
    review: vi.fn(),
    list: vi.fn(),
    portfolio: vi.fn(),
  });
  if (uncertain) expect(restored.getSnapshot().intent).toMatchObject({ kind: 'EXTRACT', request });
  else expect(restored.getSnapshot().rejectedExtraction).toEqual(request);
  expect(await restored.dispatch({ kind: 'SUBMIT', request: evidenceRequest })).toBe(!uncertain);
  expect(submit).toHaveBeenCalledTimes(uncertain ? 0 : 1);
  expect(extract).toHaveBeenCalledTimes(1);
});
