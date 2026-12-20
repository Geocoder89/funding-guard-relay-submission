import {
  evaluateTransfers,
  generateFundingAlternatives,
  ENGINE_VERSION,
} from '@funding-guard/domain';
import type { FinancialSnapshot } from '@funding-guard/domain';
import type { SavedDecision } from '@funding-guard/contracts';
import { mainSnapshot } from '../../../packages/domain/test/helpers.js';
import { revised, restricted } from '../../../packages/domain/test/planner.helpers.js';

import { planId } from '../src/application/decisions.js';

export function intelligenceDecision(
  snapshot: FinancialSnapshot = mainSnapshot(),
  id = 'decision-demo',
  request: SavedDecision['inputs']['request'] = {
    transfers: [{ sourceAccountId: 'A', destinationAccountId: 'B', amountCents: 400000 }],
    alternativeDestinationAccountId: 'B',
  },
): SavedDecision {
  const original = evaluateTransfers(snapshot, { transfers: request.transfers });
  const alternatives = request.alternativeDestinationAccountId
    ? generateFundingAlternatives(snapshot, {
        destinationAccountId: request.alternativeDestinationAccountId,
      })
    : null;
  const plans: SavedDecision['results']['plans'][number][] = [];
  if (original.valid && original.transfers.length)
    plans.push({
      id: planId(original.transfers),
      roles: ['ORIGINAL'],
      transfers: original.transfers,
    });
  if (alternatives?.valid)
    for (const candidate of alternatives.candidates) {
      const id = planId(candidate.transfers);
      const existing = plans.find((p) => p.id === id);
      if (existing) existing.roles.push('ALTERNATIVE');
      else plans.push({ id, roles: ['ALTERNATIVE'], transfers: candidate.transfers });
    }
  return {
    id,
    inputs: { snapshot, request },
    results: { original, alternatives, plans },
    snapshotVersion: snapshot.version,
    policyVersion: snapshot.policy.version,
    engineVersion: ENGINE_VERSION,
    asOf: snapshot.asOf,
    horizonEnd: snapshot.horizonEnd,
    recordedAt: '2026-11-26T00:00:00Z',
  };
}

export function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

export const intelligenceCaseIds = [
  'initial',
  'revised-kitchen',
  'restricted',
  'pending-evidence',
] as const;
export function syntheticIntelligenceCase(id: (typeof intelligenceCaseIds)[number]) {
  const snapshot =
    id === 'restricted'
      ? restricted()
      : id === 'revised-kitchen' || id === 'pending-evidence'
        ? revised()
        : mainSnapshot();
  if (id === 'pending-evidence')
    snapshot.evidence = [
      {
        id: 'synthetic-pending',
        businessId: snapshot.businessId,
        matchedObligationId: 'bill-a',
        status: 'PENDING_REVIEW',
        material: true,
      },
    ];
  return intelligenceDecision(snapshot, 'synthetic-' + id);
}
