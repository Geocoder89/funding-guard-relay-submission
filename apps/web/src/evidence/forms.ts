import { evidenceRequestSchema, reviewRequestSchema } from '@funding-guard/contracts';
import type {
  EvidenceRequest,
  ReviewRequest,
  PortfolioResponse,
  EvidenceResponse,
} from '@funding-guard/contracts';
export function parseEvidenceUsd(input: string): number {
  if (!/^(0|[1-9]\d*)(\.\d{1,2})?$/.test(input) || input.length > 20)
    throw new Error('Enter nonnegative USD with at most two decimal places.');
  const [whole = '', fraction = ''] = input.split('.');
  const value = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
  if (value > BigInt(Number.MAX_SAFE_INTEGER))
    throw new Error('Amount exceeds the safe integer-cent limit.');
  return Number(value);
}
export interface EvidenceDraft {
  sourceType: EvidenceRequest['sourceType'];
  sourceReference: string;
  originalText: string;
  observedAt: string;
  candidateObligationId: string;
  amount: string;
  amountMeaning: EvidenceRequest['observation']['amountMeaning'];
  currency: string;
  dueDate: string;
  excerpt: string;
  ambiguities: string;
}
export const emptyEvidenceDraft = (): EvidenceDraft => ({
  sourceType: 'MANUAL_NOTE',
  sourceReference: '',
  originalText: '',
  observedAt: '',
  candidateObligationId: '',
  amount: '',
  amountMeaning: 'UNKNOWN',
  currency: '',
  dueDate: '',
  excerpt: '',
  ambiguities: '',
});
export function evidenceInput(draft: EvidenceDraft, p: PortfolioResponse): EvidenceRequest {
  const compared = p.obligationRevisions.find(
    (r) => r.obligationId === draft.candidateObligationId,
  );
  if (draft.candidateObligationId && !compared)
    throw new Error('Current obligation revision unavailable. Refresh and reconsider.');
  return evidenceRequestSchema.parse({
    expectedSnapshotVersion: p.snapshot.version,
    sourceType: draft.sourceType,
    sourceReference: draft.sourceReference,
    originalText: draft.originalText,
    observedAt: draft.observedAt,
    observation: {
      candidateObligationId: draft.candidateObligationId || null,
      comparedRevisionId: compared?.currentRevisionId ?? null,
      amountCents: draft.amount === '' ? null : parseEvidenceUsd(draft.amount),
      amountMeaning: draft.amountMeaning,
      currency: draft.currency || null,
      dueDate: draft.dueDate || null,
      excerpt: draft.excerpt || null,
      ambiguities: draft.ambiguities === '' ? [] : draft.ambiguities.split('\n'),
    },
  });
}
export interface ReviewDraft {
  obligationId: string;
  amount: string;
  dueDate: string;
  reason: string;
  verified: boolean;
}
export function reviewInput(
  action: 'CONFIRM' | 'DISMISS',
  draft: ReviewDraft,
  e: EvidenceResponse,
  p: PortfolioResponse,
): ReviewRequest {
  const target = action === 'CONFIRM' ? draft.obligationId : e.matchedObligationId;
  const obligation = p.snapshot.obligations.find((o) => o.id === target),
    revision = p.obligationRevisions.find((r) => r.obligationId === target);
  if (e.status !== 'PENDING_REVIEW')
    throw new Error('Evidence already reviewed. Refresh current information.');
  if (action === 'CONFIRM') {
    if (!draft.verified)
      throw new Error('Explicitly confirm the outstanding USD amount, due date and target.');
    if (
      !obligation ||
      obligation.status !== 'OPEN' ||
      !revision ||
      (e.matchedObligationId !== null && e.matchedObligationId !== target)
    )
      throw new Error('Invalid review target.');
    if (e.comparedRevisionId !== null && e.comparedRevisionId !== revision.currentRevisionId)
      throw new Error(
        'Compared revision is no longer current. Dismiss with a reason or submit new evidence; confirmation cannot bypass the backend guard.',
      );
  }
  return reviewRequestSchema.parse({
    action,
    expectedSnapshotVersion: p.snapshot.version,
    expectedRevisionId: revision?.currentRevisionId ?? null,
    reason: draft.reason,
    ...(action === 'CONFIRM'
      ? {
          correction: {
            obligationId: target,
            currency: 'USD',
            amountMeaning: 'OUTSTANDING_BALANCE',
            outstandingAmountCents: parseEvidenceUsd(draft.amount),
            dueDate: draft.dueDate,
          },
        }
      : {}),
  });
}
export function formError(error: unknown): string {
  if (error && typeof error === 'object' && 'issues' in error && Array.isArray(error.issues))
    return error.issues
      .map(
        (issue: { path: unknown[]; message: string }) =>
          `${issue.path.join('.')}: ${issue.message}`,
      )
      .join('; ');
  return error instanceof Error ? error.message : 'Invalid input';
}
