import type { SavedDecision } from '@funding-guard/contracts';
import type {
  DownstreamExposure,
  PortfolioFunding,
  TransferEvaluation,
} from '@funding-guard/domain';
import { canonicalTransfers, planId } from './decisions.js';
import { fail } from './errors.js';

const byId = <T>(items: readonly T[], key: (item: T) => string) =>
  [...items].sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));

export function buildIntelligenceFacts(decision: SavedDecision, requested?: string) {
  const { original, alternatives, plans } = decision.results;
  const ranked = alternatives?.valid ? alternatives.candidates : [];
  const candidate = requested ? ranked.find((c) => planId(c.transfers) === requested) : ranked[0];
  const alternativeId = candidate ? planId(candidate.transfers) : null;
  const stored =
    alternativeId &&
    plans.find(
      (p) =>
        p.id === alternativeId && p.roles.includes('ALTERNATIVE') && planId(p.transfers) === p.id,
    );
  if (requested && !stored) fail(422, 'INTELLIGENCE_COMPARISON_NOT_FOUND');
  if (candidate && !stored) fail(409, 'INCOMPATIBLE_DECISION');
  const originalId =
    original.valid && original.transfers.length ? planId(original.transfers) : null;
  if (
    originalId &&
    !plans.some(
      (p) => p.id === originalId && p.roles.includes('ORIGINAL') && planId(p.transfers) === p.id,
    )
  )
    fail(409, 'INCOMPATIBLE_DECISION');
  const snapshot = decision.inputs.snapshot;
  const destinations = [
    ...new Set(decision.inputs.request.transfers.map((t) => t.destinationAccountId)),
  ];
  const objectiveAccountId = destinations.length === 1 ? destinations[0]! : null;
  const exposure = (e: DownstreamExposure) => ({
    potentiallyAffectedObligationIds: [...e.potentiallyAffectedObligationIds].sort(),
    affectedMilestoneIds: [...e.affectedMilestoneIds].sort(),
    receipts: { ...e.receipts, receiptIds: [...e.receipts.receiptIds].sort() },
    receiptDetails: byId(
      snapshot.expectedReceipts.filter((r) => e.receipts.receiptIds.includes(r.id)),
      (r) => r.id,
    ).map(({ id, destinationAccountId, amountCents, expectedDate }) => ({
      id,
      destinationAccountId,
      amountCents,
      expectedDate,
    })),
    dependencies: byId(e.dependencies, (e) => e.id).map((edge) => {
      const identity = { id: edge.id, fromNodeId: edge.fromNodeId, toNodeId: edge.toNodeId };
      return edge.fromNodeType === 'OBLIGATION'
        ? { ...identity, fromNodeType: edge.fromNodeType, toNodeType: 'MILESTONE' as const }
        : { ...identity, fromNodeType: edge.fromNodeType, toNodeType: edge.toNodeType };
    }),
  });
  const funding = (f: PortfolioFunding) => ({
    totalFundingGapCents: f.totalFundingGapCents,
    totalObligationShortfallCents: f.totalObligationShortfallCents,
    totalReserveDeficiencyCents: f.totalReserveDeficiencyCents,
    accounts: byId(f.accounts, (a) => a.accountId).map((a) => ({
      accountId: a.accountId,
      fundingGapCents: a.fundingGapCents,
      obligationShortfallCents: a.obligationShortfallCents,
      reserveDeficiencyCents: a.reserveDeficiencyCents,
      includedObligationIds: [...a.includedObligationIds].sort(),
    })),
  });
  const evaluate = (value: TransferEvaluation, id: string | null) => {
    if (!value.valid)
      return {
        valid: false as const,
        planId: null,
        selectionEligibility: value.selectionEligibility,
        issues: byId(value.issues, (i) => i.path + ':' + i.code).map((i) => i.code),
      };
    return {
      valid: true as const,
      planId: id,
      transfers: canonicalTransfers(value.transfers),
      movement: value.movement,
      funding: value.funding,
      evidence: value.evidence,
      selectionEligibility: value.selectionEligibility,
      baseline: funding(value.baseline),
      postTransfer: value.postTransfer && funding(value.postTransfer),
      gapChanges: byId(value.gapChanges, (g) => g.accountId),
      baselineExposure: exposure(value.baselineExposure),
      postTransferExposure: value.postTransferExposure && exposure(value.postTransferExposure),
      exposureChanges: value.exposureChanges && {
        newlyExposed: {
          ...value.exposureChanges.newlyExposed,
          receiptIds: [...value.exposureChanges.newlyExposed.receiptIds].sort(),
        },
        preExistingRemaining: {
          ...value.exposureChanges.preExistingRemaining,
          receiptIds: [...value.exposureChanges.preExistingRemaining.receiptIds].sort(),
        },
        noLongerIdentified: {
          ...value.exposureChanges.noLongerIdentified,
          receiptIds: [...value.exposureChanges.noLongerIdentified.receiptIds].sort(),
        },
      },
      findings: byId(value.findings, (f) => JSON.stringify([f.code, f.subjectId, f.relatedId])),
    };
  };
  return {
    decisionId: decision.id,
    snapshotVersion: decision.snapshotVersion,
    policyVersion: decision.policyVersion,
    engineVersion: decision.engineVersion,
    asOf: decision.asOf,
    horizonEnd: decision.horizonEnd,
    currency: snapshot.currency,
    objectiveAccountId,
    invalidAlternativeIssues:
      alternatives && !alternatives.valid
        ? byId(alternatives.issues, (i) => i.path + ':' + i.code).map((i) => i.code)
        : [],
    proposal: evaluate(original, originalId),
    comparison: candidate
      ? {
          plan: evaluate(candidate.evaluation, alternativeId),
          fundedAmountCents: candidate.fundedAmountCents,
          residualTargetGapCents: candidate.residualTargetGapCents,
          softReserveConsumption: byId(candidate.softReserveConsumption, (r) => r.accountId),
          incrementalSoftReserveConsumptionCents: candidate.incrementalSoftReserveConsumptionCents,
        }
      : null,
    alternatives: alternatives?.valid
      ? {
          destinationAccountId: alternatives.destinationAccountId,
          targetGapCents: alternatives.targetGapCents,
          maximumFundableCents: alternatives.maximumFundableCents,
          coverage: alternatives.coverage,
          donors: byId(alternatives.donors, (d) => d.accountId).map((d) => ({
            ...d,
            exclusionReasons: [...d.exclusionReasons],
          })),
          uncertainties: byId(alternatives.uncertainties, (f) =>
            JSON.stringify([f.code, f.subjectId, f.relatedId]),
          ),
        }
      : null,
    pendingEvidence: byId(
      snapshot.evidence.filter((e) => e.material && e.status === 'PENDING_REVIEW'),
      (e) => e.id,
    ).map((e) => ({ id: e.id, obligationId: e.matchedObligationId })),
  };
}
export type IntelligenceFacts = ReturnType<typeof buildIntelligenceFacts>;
