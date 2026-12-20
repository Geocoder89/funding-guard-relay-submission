import { ENGINE_VERSION, evaluateTransfers } from './evaluator.js';
import { compareIds } from './funding.js';
import { checkedAdd, checkedSubtract, checkedSum } from './money.js';
import { evaluateSnapshot, inputFailure, parseFundingRequest } from './validation.js';
import type {
  DonorCapacity,
  DonorExclusionReason,
  FundingAlternatives,
  FundingCandidate,
  FundingCoverage,
  Transfer,
} from './types.js';

function compareNumber(left: number, right: number): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

/** Numeric cents in the final lexicographic tuple, not stringified monetary amounts. */
function compareCandidates(left: FundingCandidate, right: FundingCandidate): number {
  const priority =
    compareNumber(right.fundedAmountCents, left.fundedAmountCents) ||
    compareNumber(
      left.incrementalSoftReserveConsumptionCents,
      right.incrementalSoftReserveConsumptionCents,
    ) ||
    compareNumber(left.transfers.length, right.transfers.length);
  if (priority) return priority;
  for (let i = 0; i < left.transfers.length; i++) {
    const a = left.transfers[i]!;
    const b = right.transfers[i]!;
    const order =
      compareIds(a.sourceAccountId, b.sourceAccountId) ||
      compareIds(a.destinationAccountId, b.destinationAccountId) ||
      compareNumber(a.amountCents, b.amountCents);
    if (order) return order;
  }
  return 0;
}

function allocate(
  donors: readonly DonorCapacity[],
  destinationAccountId: string,
  target: number,
  capacityOrder: boolean,
): Transfer[] {
  const allocated = new Map<string, number>();
  let remaining = target;
  for (const preferred of [true, false]) {
    const available = donors
      .map((donor) => ({
        accountId: donor.accountId,
        amount: preferred
          ? donor.permittedPreferredCapacityCents
          : checkedSubtract(donor.permittedCapacityCents, allocated.get(donor.accountId) ?? 0),
      }))
      .sort(
        (a, b) =>
          (capacityOrder ? compareNumber(b.amount, a.amount) : 0) ||
          compareIds(a.accountId, b.accountId),
      );
    for (const donor of available) {
      if (remaining === 0) break;
      const amount = Math.min(remaining, donor.amount);
      if (amount === 0) continue;
      allocated.set(donor.accountId, checkedAdd(allocated.get(donor.accountId) ?? 0, amount));
      remaining = checkedSubtract(remaining, amount);
    }
  }
  return [...allocated]
    .sort(([a], [b]) => compareIds(a, b))
    .map(([sourceAccountId, amountCents]) => ({
      sourceAccountId,
      destinationAccountId,
      amountCents,
    }));
}

/** Pure, direct-donor planning for one baseline gap. Never selects or moves money. */
export function generateFundingAlternatives(
  snapshotInput: unknown,
  requestInput: unknown,
): FundingAlternatives {
  const validated = evaluateSnapshot(snapshotInput);
  if (!validated.valid) return validated;
  const { snapshot, funding: baseline, exposure: baselineExposure, uncertainties } = validated;
  try {
    const { destinationAccountId } = parseFundingRequest(requestInput, snapshot);
    const destination = baseline.accounts.find(
      (account) => account.accountId === destinationAccountId,
    )!;
    const targetGapCents = destination.fundingGapCents;
    const accounts = new Map(snapshot.accounts.map((account) => [account.id, account]));
    const permissions = new Map(
      snapshot.policy.transferPermissions
        .filter((pair) => pair.destinationAccountId === destinationAccountId)
        .map((pair) => [pair.sourceAccountId, pair.allowed]),
    );
    const donors: DonorCapacity[] = baseline.accounts
      .filter((position) => position.accountId !== destinationAccountId)
      .map((position) => {
        const exclusionReasons: DonorExclusionReason[] = [];
        if (!accounts.get(position.accountId)!.outgoingTransfersAllowed)
          exclusionReasons.push('OUTGOING_TRANSFERS_RESTRICTED');
        const permission = permissions.get(position.accountId);
        if (permission === undefined) exclusionReasons.push('TRANSFER_PERMISSION_MISSING');
        else if (!permission) exclusionReasons.push('TRANSFER_PERMISSION_DENIED');
        if (position.rawSurplusCents === 0) exclusionReasons.push('INSUFFICIENT_SURPLUS');
        return {
          accountId: position.accountId,
          rawSurplusCents: position.rawSurplusCents,
          preferredCapacityCents: position.preferredCapacityCents,
          permittedCapacityCents: exclusionReasons.length ? 0 : position.rawSurplusCents,
          permittedPreferredCapacityCents: exclusionReasons.length
            ? 0
            : position.preferredCapacityCents,
          exclusionReasons: exclusionReasons.sort(compareIds),
        };
      });
    const maximumFundableCents = Math.min(
      targetGapCents,
      checkedSum(donors.map((d) => d.permittedCapacityCents)),
    );
    const candidates: FundingCandidate[] = [];
    const rejectedCandidates: {
      transfers: readonly Transfer[];
      evaluation: ReturnType<typeof evaluateTransfers>;
    }[] = [];
    const seen = new Set<string>();
    const positions = new Map(baseline.accounts.map((position) => [position.accountId, position]));
    for (const capacityOrder of [false, true]) {
      const transfers = allocate(donors, destinationAccountId, targetGapCents, capacityOrder);
      if (!transfers.length) continue;
      const key = JSON.stringify(transfers);
      if (seen.has(key)) continue;
      seen.add(key);
      const evaluation = evaluateTransfers(snapshot, { transfers });
      if (
        !evaluation.valid ||
        evaluation.movement !== 'ALLOWED' ||
        !evaluation.postTransfer ||
        evaluation.gapChanges.some((gap) => gap.afterCents > gap.beforeCents)
      ) {
        rejectedCandidates.push({ transfers, evaluation });
        continue;
      }
      const postPositions = new Map(
        evaluation.postTransfer.accounts.map((position) => [position.accountId, position]),
      );
      const softReserveConsumption = transfers.map((transfer) => {
        const before = positions.get(transfer.sourceAccountId)!;
        const after = postPositions.get(transfer.sourceAccountId)!;
        const beforeBufferCents = Math.min(before.softReserveCents, before.rawSurplusCents);
        const afterBufferCents = Math.min(after.softReserveCents, after.rawSurplusCents);
        return {
          accountId: before.accountId,
          beforeBufferCents,
          afterBufferCents,
          consumedCents: checkedSubtract(beforeBufferCents, afterBufferCents),
        };
      });
      const fundedAmountCents = checkedSum(transfers.map((transfer) => transfer.amountCents));
      candidates.push({
        transfers,
        fundedAmountCents,
        residualTargetGapCents: checkedSubtract(targetGapCents, fundedAmountCents),
        softReserveConsumption,
        incrementalSoftReserveConsumptionCents: checkedSum(
          softReserveConsumption.map((item) => item.consumedCents),
        ),
        evaluation,
      });
    }
    candidates.sort(compareCandidates);
    const best = candidates[0];
    const fundedAmountCents = best?.fundedAmountCents ?? 0;
    const residualTargetGapCents = checkedSubtract(targetGapCents, fundedAmountCents);
    const coverage: FundingCoverage =
      targetGapCents === 0
        ? 'NO_FUNDING_NEEDED'
        : !best
          ? 'NO_PLAN_FOUND'
          : residualTargetGapCents === 0
            ? 'FULL_PLAN'
            : 'PARTIAL_PLAN';
    return {
      valid: true,
      engineVersion: ENGINE_VERSION,
      snapshotVersion: snapshot.version,
      policyVersion: snapshot.policy.version,
      destinationAccountId,
      targetGapCents,
      maximumFundableCents,
      fundedAmountCents,
      residualTargetGapCents,
      coverage,
      status: uncertainties.length ? 'BLOCKED_BY_EVIDENCE' : coverage,
      selectionEligibility: best?.evaluation.selectionEligibility ?? 'BLOCKED',
      baseline,
      baselineExposure,
      uncertainties,
      evidence: uncertainties.some((finding) => finding.code === 'UNRESOLVED_MATERIAL_EVIDENCE')
        ? 'UNRESOLVED_MATERIAL_EVIDENCE'
        : 'CLEAR',
      donors,
      candidates,
      rejectedCandidates,
    };
  } catch (error) {
    return inputFailure(error, 'planner.aggregates');
  }
}
