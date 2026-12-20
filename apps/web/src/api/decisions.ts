import type { EvaluationRequest, SelectionRequest } from '@funding-guard/contracts';
import { apiRequest, ApiError } from './client';
import {
  isSavedDecision,
  isDecisionDetail,
  isSelectionResponse,
  sameTransfers,
} from './decision-response';
export async function evaluateDecision(input: EvaluationRequest, signal: AbortSignal) {
  const result = await apiRequest('/api/decisions/evaluate', isSavedDecision, signal, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (
    !sameTransfers(input.transfers, result.inputs.request.transfers) ||
    input.alternativeDestinationAccountId !== result.inputs.request.alternativeDestinationAccountId
  )
    throw new ApiError('INVALID_RESPONSE');
  return result;
}
export async function fetchDecision(id: string, signal: AbortSignal) {
  const result = await apiRequest(
    `/api/decisions/${encodeURIComponent(id)}`,
    isDecisionDetail,
    signal,
  );
  if (result.decision.id !== id) throw new ApiError('INVALID_RESPONSE');
  return result;
}
export async function selectDecision(
  id: string,
  input: SelectionRequest,
  key: string,
  signal: AbortSignal,
) {
  const result = await apiRequest(
    `/api/decisions/${encodeURIComponent(id)}/select`,
    isSelectionResponse,
    signal,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
      body: JSON.stringify(input),
    },
  );
  if (
    result.decisionId !== id ||
    result.planId !== input.planId ||
    result.acknowledgements.residualPortfolioGaps !== input.acknowledgements.residualPortfolioGaps
  )
    throw new ApiError('INVALID_RESPONSE');
  return result;
}
