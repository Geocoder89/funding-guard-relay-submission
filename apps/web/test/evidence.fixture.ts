import type { EvidenceRequest, EvidenceResponse, ReviewRequest } from '@funding-guard/contracts';
export const evidenceRequest: EvidenceRequest = {
  expectedSnapshotVersion: 1,
  sourceType: 'SUPPLIER_EMAIL',
  sourceReference: 'synthetic/email',
  originalText: 'Outstanding USD 10000 due 2026-12-01.',
  observedAt: '2026-11-26T12:00:00Z',
  observation: {
    candidateObligationId: 'bill-a',
    comparedRevisionId: 'bill-a-revision-1',
    amountCents: 1000000,
    amountMeaning: 'OUTSTANDING_BALANCE',
    currency: 'USD',
    dueDate: '2026-12-01',
    excerpt: 'USD 10000',
    ambiguities: [],
  },
};
export function evidenceFixture(): EvidenceResponse {
  return {
    id: 'evidence-1',
    sourceType: evidenceRequest.sourceType,
    sourceReference: evidenceRequest.sourceReference,
    originalText: evidenceRequest.originalText,
    observedAt: evidenceRequest.observedAt,
    recordedAt: '2026-12-02T12:00:00Z',
    observation: structuredClone(evidenceRequest.observation),
    status: 'PENDING_REVIEW',
    material: true,
    matchedObligationId: 'bill-a',
    comparedRevisionId: 'bill-a-revision-1',
    humanCorrections: null,
    reviewReason: null,
    reviewedAt: null,
    resultingRevisionId: null,
  };
}
export const reviewRequest: Extract<ReviewRequest, { action: 'CONFIRM' }> = {
  action: 'CONFIRM',
  expectedSnapshotVersion: 2,
  expectedRevisionId: 'bill-a-revision-1',
  reason: 'Verified outstanding balance',
  correction: {
    obligationId: 'bill-a',
    currency: 'USD',
    amountMeaning: 'OUTSTANDING_BALANCE',
    outstandingAmountCents: 1000000,
    dueDate: '2026-12-01',
  },
};
export function confirmedFixture(): EvidenceResponse {
  return {
    ...evidenceFixture(),
    status: 'CONFIRMED',
    humanCorrections: structuredClone(reviewRequest),
    reviewReason: reviewRequest.reason,
    reviewedAt: '2026-12-02T12:01:00Z',
    resultingRevisionId: 'revision-2',
  };
}
export const memoryStorage = () => {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
    removeItem: (key: string) => {
      data.delete(key);
    },
  };
};
