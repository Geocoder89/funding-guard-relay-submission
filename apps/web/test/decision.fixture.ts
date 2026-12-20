import type { SavedDecision, EvaluationRequest, StoredPlan } from '@funding-guard/contracts';
import {
  evaluateTransfers,
  generateFundingAlternatives,
  ENGINE_VERSION,
} from '@funding-guard/domain';
import type { FinancialSnapshot, Transfer } from '@funding-guard/domain';
import { portfolioFixture } from './portfolio.fixture';
import { sameTransfers } from '../src/api/decision-response';
export const mainRequest: EvaluationRequest = {
  transfers: [{ sourceAccountId: 'A', destinationAccountId: 'B', amountCents: 400000 }],
  alternativeDestinationAccountId: 'B',
};
export function decisionFixture(
  snapshot: FinancialSnapshot = portfolioFixture().snapshot,
  request = mainRequest,
): SavedDecision {
  const original = evaluateTransfers(snapshot, { transfers: request.transfers });
  const alternatives = request.alternativeDestinationAccountId
    ? generateFundingAlternatives(snapshot, {
        destinationAccountId: request.alternativeDestinationAccountId,
      })
    : null;
  const plans: StoredPlan[] = [];
  const add = (transfers: readonly Transfer[], role: 'ORIGINAL' | 'ALTERNATIVE') => {
    const existing = plans.find((p) => sameTransfers(p.transfers, transfers));
    if (existing) existing.roles.push(role);
    else plans.push({ id: `server-plan-${plans.length}`, transfers, roles: [role] });
  };
  if (original.valid && original.transfers.length) add(original.transfers, 'ORIGINAL');
  if (alternatives?.valid) for (const c of alternatives.candidates) add(c.transfers, 'ALTERNATIVE');
  return {
    id: 'saved-decision',
    snapshotVersion: snapshot.version,
    policyVersion: snapshot.policy.version,
    engineVersion: ENGINE_VERSION,
    asOf: snapshot.asOf,
    horizonEnd: snapshot.horizonEnd,
    recordedAt: '2026-11-30T12:00:00Z',
    inputs: { snapshot, request },
    results: { original, alternatives, plans },
  };
}
