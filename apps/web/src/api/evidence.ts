import {
  evidenceRequestSchema,
  extractionProvenanceSchema,
  extractionRequestSchema,
  reviewRequestSchema,
  observationSchema,
} from '@funding-guard/contracts';
import type {
  EvidenceResponse,
  EvidenceMutationResponse,
  EvidenceRequest,
  ExtractionRequest,
  ReviewRequest,
  HistoryResponse,
  DecisionDetail,
} from '@funding-guard/contracts';
import { apiRequest, ApiError } from './client';
import { object, nullable, literal, boolean, version, record } from './portfolio-response';
import { isDecisionDetail } from './decision-response';
export const timestamp = (v: unknown) =>
  typeof v === 'string' && /^\d{4}-\d\d-\d\dT/.test(v) && Number.isFinite(Date.parse(v));
const id = (v: unknown) => typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(v);
const bounded = (max: number) => (v: unknown) =>
  typeof v === 'string' && v.length > 0 && v.length <= max;
const evidenceShape = object<EvidenceResponse>({
  extraction: (v) => v === undefined || extractionProvenanceSchema.safeParse(v).success,
  id,
  sourceType: literal('MANUAL_NOTE', 'SUPPLIER_EMAIL', 'INVOICE'),
  sourceReference: bounded(500),
  originalText: bounded(32000),
  observedAt: timestamp,
  recordedAt: timestamp,
  observation: (v) => observationSchema.safeParse(v).success,
  status: literal('PENDING_REVIEW', 'CONFIRMED', 'DISMISSED'),
  material: boolean,
  matchedObligationId: nullable(id),
  comparedRevisionId: nullable(id),
  humanCorrections: nullable((v) => reviewRequestSchema.safeParse(v).success),
  reviewReason: nullable(bounded(2000)),
  reviewedAt: nullable(timestamp),
  resultingRevisionId: nullable(id),
});
export function isEvidence(v: unknown): v is EvidenceResponse {
  if (!evidenceShape(v)) return false;
  if (
    v.extraction &&
    (!v.material ||
      v.extraction.metadata.validated?.candidates.some((c) =>
        c.spans.some(
          (s) =>
            s.end <= s.start ||
            s.end > v.originalText.length ||
            v.originalText.slice(s.start, s.end) !== s.text,
        ),
      ))
  )
    return false;
  if (v.observation.excerpt !== null && !v.originalText.includes(v.observation.excerpt))
    return false;
  if (v.status === 'PENDING_REVIEW')
    return (
      v.humanCorrections === null &&
      v.reviewedAt === null &&
      v.reviewReason === null &&
      v.resultingRevisionId === null
    );
  const review = v.humanCorrections;
  if (!review || v.reviewedAt === null || v.reviewReason !== review.reason) return false;
  return v.status === 'CONFIRMED'
    ? review.action === 'CONFIRM' &&
        v.resultingRevisionId !== null &&
        v.matchedObligationId === review.correction.obligationId
    : review.action === 'DISMISS' && v.resultingRevisionId === null;
}
export type Cursor = { beforeAt: string; beforeId: string };
export function historyGuard<T>(check: (v: unknown) => v is T) {
  return (v: unknown): v is HistoryResponse<T> =>
    record(v) &&
    Array.isArray(v['items']) &&
    v['items'].every(check) &&
    new Set(
      v['items'].map(
        (x) =>
          (x as { id?: string; decision?: { id: string } }).id ??
          (x as { decision: { id: string } }).decision.id,
      ),
    ).size === v['items'].length &&
    (v['next'] === null ||
      object<Cursor>({
        beforeAt: timestamp,
        beforeId: (value) =>
          id(value) ||
          (typeof value === 'string' &&
            /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}\.[A-Za-z0-9_-]{43}$/.test(value)),
      })(v['next']));
}
export function historyPath(path: string, cursor: Cursor | null, limit = 20) {
  const query = new URLSearchParams({ limit: String(limit) });
  if (cursor) {
    query.set('beforeAt', cursor.beforeAt);
    query.set('beforeId', cursor.beforeId);
  }
  return `${path}?${query}`;
}
export function fetchEvidence(cursor: Cursor | null, signal: AbortSignal, limit = 20) {
  return apiRequest(historyPath('/api/evidence', cursor, limit), historyGuard(isEvidence), signal);
}
export function fetchDecisionHistory(cursor: Cursor | null, signal: AbortSignal, limit = 20) {
  return apiRequest(
    historyPath('/api/decisions', cursor, limit),
    historyGuard(isDecisionDetail),
    signal,
  );
}
const mutation = object<EvidenceMutationResponse>({
  evidence: isEvidence,
  snapshotVersion: version,
});
export async function submitEvidence(request: EvidenceRequest, signal: AbortSignal) {
  const input = evidenceRequestSchema.parse(request);
  const result = await apiRequest('/api/evidence', mutation, signal, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (
    result.snapshotVersion !== input.expectedSnapshotVersion + 1 ||
    result.evidence.status !== 'PENDING_REVIEW' ||
    !sameObservation(result.evidence, input)
  )
    throw new ApiError('INVALID_RESPONSE');
  return result;
}
export function sameObservation(e: EvidenceResponse, r: EvidenceRequest | ExtractionRequest) {
  return (
    e.sourceType === r.sourceType &&
    e.sourceReference === r.sourceReference &&
    e.originalText === r.originalText &&
    Date.parse(e.observedAt) === Date.parse(r.observedAt) &&
    ('expectedProvider' in r
      ? e.extraction?.metadata.origin === r.expectedProvider &&
        e.extraction.metadata.expectedSnapshotVersion === r.expectedSnapshotVersion
      : e.extraction === undefined &&
        JSON.stringify(observationSchema.parse(e.observation)) ===
          JSON.stringify(observationSchema.parse(r.observation)))
  );
}
export async function extractEvidence(request: ExtractionRequest, signal: AbortSignal) {
  const input = extractionRequestSchema.parse(request);
  const result = await apiRequest('/api/evidence/extract', mutation, signal, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (
    result.snapshotVersion !== input.expectedSnapshotVersion + 1 ||
    result.evidence.status !== 'PENDING_REVIEW' ||
    !sameObservation(result.evidence, input)
  )
    throw new ApiError('INVALID_RESPONSE');
  return result;
}
export async function reviewEvidence(id: string, request: ReviewRequest, signal: AbortSignal) {
  const input = reviewRequestSchema.parse(request);
  const result = await apiRequest(
    `/api/evidence/${encodeURIComponent(id)}/review`,
    mutation,
    signal,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    },
  );
  if (
    result.evidence.id !== id ||
    result.snapshotVersion !== input.expectedSnapshotVersion + 1 ||
    JSON.stringify(reviewRequestSchema.parse(result.evidence.humanCorrections)) !==
      JSON.stringify(input) ||
    result.evidence.status !== (input.action === 'CONFIRM' ? 'CONFIRMED' : 'DISMISSED')
  )
    throw new ApiError('INVALID_RESPONSE');
  return result;
}
export type EvidencePage = HistoryResponse<EvidenceResponse>;
export type DecisionPage = HistoryResponse<DecisionDetail>;
