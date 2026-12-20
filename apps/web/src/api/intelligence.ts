import {
  intelligenceRequestSchema,
  intelligenceResponseSchema,
  narrativeRequestSchema,
  narrativeResponseSchema,
} from '@funding-guard/contracts';
import type {
  IntelligenceResponse,
  NarrativeResponse,
  SavedDecision,
} from '@funding-guard/contracts';
import { apiRequest } from './client';
import { storedPlan } from './decision-response';

export function comparisonOptions(decision: SavedDecision) {
  const alternatives = decision.results.alternatives;
  return alternatives?.valid
    ? alternatives.candidates.flatMap((candidate, rank) => {
        const plan = storedPlan(decision, candidate.transfers, 'ALTERNATIVE');
        return plan ? [{ id: plan.id, rank: rank + 1 }] : [];
      })
    : [];
}

export function fetchIntelligence(
  decision: SavedDecision,
  comparisonPlanId: string | null,
  signal: AbortSignal,
  request: typeof fetch = fetch,
) {
  const body = intelligenceRequestSchema.parse({
    expectedSnapshotVersion: decision.snapshotVersion,
    ...(comparisonPlanId !== null ? { comparisonPlanId } : {}),
  });
  return apiRequest(
    `/api/decisions/${encodeURIComponent(decision.id)}/intelligence`,
    (value): value is IntelligenceResponse => {
      const parsed = intelligenceResponseSchema.safeParse(value);
      return (
        parsed.success &&
        parsed.data.decisionId === decision.id &&
        parsed.data.snapshotVersion === decision.snapshotVersion &&
        parsed.data.comparisonPlanId === comparisonPlanId &&
        parsed.data.facts.policyVersion === decision.policyVersion &&
        parsed.data.facts.engineVersion === decision.engineVersion
      );
    },
    signal,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
    request,
  );
}

export function fetchNarrative(
  decision: SavedDecision,
  comparisonPlanId: string | null,
  mode: 'BASELINE' | 'EXPLAIN',
  signal: AbortSignal,
  request: typeof fetch = fetch,
  onSuccess?: (headers: Headers) => void,
) {
  const body = narrativeRequestSchema.parse({
    mode,
    expectedSnapshotVersion: decision.snapshotVersion,
    ...(comparisonPlanId !== null ? { comparisonPlanId } : {}),
  });
  return apiRequest(
    `/api/decisions/${encodeURIComponent(decision.id)}/intelligence/narrative`,
    (value): value is NarrativeResponse => {
      const parsed = narrativeResponseSchema.safeParse(value);
      return (
        parsed.success &&
        parsed.data.decisionId === decision.id &&
        parsed.data.snapshotVersion === decision.snapshotVersion &&
        parsed.data.comparisonPlanId === comparisonPlanId &&
        parsed.data.facts.policyVersion === decision.policyVersion &&
        parsed.data.facts.engineVersion === decision.engineVersion &&
        (mode !== 'BASELINE' ||
          (parsed.data.origin === 'DETERMINISTIC' && parsed.data.fallbackReason === null))
      );
    },
    signal,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
    request,
    onSuccess,
  );
}
