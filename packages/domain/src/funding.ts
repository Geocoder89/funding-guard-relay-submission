import { checkedAdd, checkedSubtract, checkedSum, positiveDifference } from './money.js';
import type {
  AccountFundingPosition,
  FinancialSnapshot,
  Finding,
  PortfolioFunding,
} from './types.js';

export function compareIds(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

/** Internal: called only after structural/reference/range validation. */
export function calculateFunding(snapshot: FinancialSnapshot): PortfolioFunding {
  const accounts: AccountFundingPosition[] = snapshot.accounts.map((account) => {
    const reserve = snapshot.policy.reserves.find((item) => item.accountId === account.id);
    if (!reserve) throw new Error('Validated snapshot must have one reserve policy per account');
    const open = snapshot.obligations.filter(
      (item) => item.fundingAccountId === account.id && item.status === 'OPEN',
    );
    const dated = open.filter(
      (item) => item.dueDate !== null && item.dueDate <= snapshot.horizonEnd,
    );
    const undated = open.filter((item) => item.dueDate === null);
    const outside = open.filter(
      (item) => item.dueDate !== null && item.dueDate > snapshot.horizonEnd,
    );
    const datedObligationsCents = checkedSum(dated.map((item) => item.outstandingAmountCents));
    const undatedObligationsCents = checkedSum(undated.map((item) => item.outstandingAmountCents));
    const committedCents = checkedAdd(datedObligationsCents, undatedObligationsCents);
    const requiredCents = checkedAdd(committedCents, reserve.hardReserveCents);
    const obligationShortfallCents = positiveDifference(
      committedCents,
      account.settledBalanceCents,
    );
    const fundingGapCents = positiveDifference(requiredCents, account.settledBalanceCents);
    const rawSurplusCents = positiveDifference(account.settledBalanceCents, requiredCents);
    const preferredCapacityCents = positiveDifference(rawSurplusCents, reserve.softReserveCents);
    const eligibleDestinationAccountIds = account.outgoingTransfersAllowed
      ? snapshot.policy.transferPermissions
          .filter((item) => item.sourceAccountId === account.id && item.allowed)
          .map((item) => item.destinationAccountId)
          .sort(compareIds)
      : [];
    return {
      accountId: account.id,
      settledBalanceCents: account.settledBalanceCents,
      datedObligationsCents,
      undatedObligationsCents,
      committedCents,
      hardReserveCents: reserve.hardReserveCents,
      softReserveCents: reserve.softReserveCents,
      requiredCents,
      obligationShortfallCents,
      reserveDeficiencyCents: checkedSubtract(fundingGapCents, obligationShortfallCents),
      fundingGapCents,
      rawSurplusCents,
      preferredCapacityCents,
      eligibleDestinationAccountIds,
      transferableSurplusCents: eligibleDestinationAccountIds.length ? rawSurplusCents : 0,
      preferredTransferableCapacityCents: eligibleDestinationAccountIds.length
        ? preferredCapacityCents
        : 0,
      includedObligationIds: [...dated, ...undated].map((item) => item.id).sort(compareIds),
      undatedObligationIds: undated.map((item) => item.id).sort(compareIds),
      outsideHorizonObligationIds: outside.map((item) => item.id).sort(compareIds),
    };
  });
  return {
    asOf: snapshot.asOf,
    horizonEnd: snapshot.horizonEnd,
    accounts,
    totalSettledCents: checkedSum(accounts.map((item) => item.settledBalanceCents)),
    totalCommittedCents: checkedSum(accounts.map((item) => item.committedCents)),
    totalRequiredCents: checkedSum(accounts.map((item) => item.requiredCents)),
    totalFundingGapCents: checkedSum(accounts.map((item) => item.fundingGapCents)),
    totalObligationShortfallCents: checkedSum(
      accounts.map((item) => item.obligationShortfallCents),
    ),
    totalReserveDeficiencyCents: checkedSum(accounts.map((item) => item.reserveDeficiencyCents)),
  };
}

export function findUncertainties(snapshot: FinancialSnapshot): Finding[] {
  return sortFindings([
    ...snapshot.obligations
      .filter((item) => item.status === 'OPEN' && item.dueDate === null)
      .map((item): Finding => ({ code: 'UNKNOWN_OBLIGATION_DUE_DATE', subjectId: item.id })),
    ...snapshot.evidence
      .filter((item) => item.material && item.status === 'PENDING_REVIEW')
      .map((item): Finding => ({ code: 'UNRESOLVED_MATERIAL_EVIDENCE', subjectId: item.id })),
  ]);
}

export function sortFindings(findings: readonly Finding[]): Finding[] {
  const unique = new Map(
    findings.map((item) => [JSON.stringify([item.code, item.subjectId, item.relatedId]), item]),
  );
  return [...unique.values()].sort(
    (a, b) =>
      compareIds(a.code, b.code) ||
      compareIds(a.subjectId, b.subjectId) ||
      compareIds(a.relatedId ?? '', b.relatedId ?? ''),
  );
}
