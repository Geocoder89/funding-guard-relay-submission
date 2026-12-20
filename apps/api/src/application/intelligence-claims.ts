import { createHash } from 'node:crypto';
import type { IntelligenceFacts } from './intelligence-facts.js';

type Scope = 'PROPOSAL' | 'COMPARISON' | 'DECISION';
type ClaimKind =
  | 'OBJECTIVE'
  | 'NEW_GAP'
  | 'RECEIPT_EXPOSURE'
  | 'DEPENDENCIES'
  | 'COMPARISON'
  | 'RESIDUAL_GAP'
  | 'RESERVE_USE'
  | 'RESTRICTION'
  | 'EVIDENCE'
  | 'NO_ALTERNATIVE';

export const intelligenceUsd = (cents: number) => {
  const value = BigInt(cents);
  return (
    'USD ' + (value / 100n).toLocaleString('en-US') + '.' + String(value % 100n).padStart(2, '0')
  );
};

export function buildClaims(
  facts: IntelligenceFacts,
  encode: (value: unknown) => string = JSON.stringify,
  narrativeLanguage = false,
) {
  const factDigest = createHash('sha256').update(encode(facts)).digest('hex');
  const claims: {
    id: string;
    kind: ClaimKind;
    scope: Scope;
    planId: string | null;
    factPaths: string[];
    mandatory: boolean;
    text: string;
  }[] = [];
  const add = (
    kind: ClaimKind,
    scope: Scope,
    factPaths: string[],
    text: string,
    mandatory = false,
  ) => {
    const planId =
      scope === 'COMPARISON'
        ? (facts.comparison?.plan.planId ?? null)
        : scope === 'PROPOSAL'
          ? facts.proposal.planId
          : null;
    const assertion = { kind, scope, planId, factPaths, text, mandatory };
    const id = createHash('sha256')
      .update(encode([factDigest, assertion]))
      .digest('hex');
    claims.push({ id, ...assertion });
  };
  const proposal = facts.proposal;
  const target = facts.objectiveAccountId;
  const position = (plan: IntelligenceFacts['proposal'], accountId: string | null) =>
    plan.valid ? plan.postTransfer?.accounts.find((a) => a.accountId === accountId) : undefined;
  const targetAfter = position(proposal, target);
  const targetBefore = proposal.valid
    ? proposal.baseline.accounts.find((a) => a.accountId === target)
    : undefined;
  add(
    'OBJECTIVE',
    'PROPOSAL',
    ['proposal', 'objectiveAccountId'],
    targetAfter
      ? `The funding gap at account ${target} goes from ${intelligenceUsd(targetBefore?.fundingGapCents ?? targetAfter.fundingGapCents)} to ${intelligenceUsd(targetAfter.fundingGapCents)} under the proposal.`
      : 'The saved proposal has no evaluated funding result for a designated destination.',
    true,
  );
  const seen = [
    ['PROPOSAL', proposal, 'proposal'],
    ...(facts.comparison
      ? [['COMPARISON', facts.comparison.plan, 'comparison.plan'] as const]
      : []),
  ] as const;
  for (const [scope, plan, path] of seen) {
    const label = scope === 'PROPOSAL' ? 'Proposal' : 'Alternative';
    const movement = !plan.valid
      ? 'Movement permission could not be evaluated.'
      : plan.movement === 'ALLOWED'
        ? 'The transfer is permitted under the recorded movement rules.'
        : 'The transfer is prohibited under the recorded movement rules.';
    const eligibility =
      plan.selectionEligibility === 'BLOCKED'
        ? 'Simulated selection is blocked.'
        : plan.selectionEligibility === 'REQUIRES_GAP_ACKNOWLEDGEMENT'
          ? 'Simulated selection requires acknowledgement of the remaining gaps.'
          : 'The plan is eligible for simulated selection.';
    if (!plan.valid || plan.selectionEligibility !== 'ELIGIBLE' || plan.movement === 'PROHIBITED')
      add(
        'RESTRICTION',
        scope,
        [path],
        narrativeLanguage
          ? `${label}: ${movement} ${eligibility}`
          : `${label} status: ${plan.valid ? plan.movement + ', ' : 'INVALID, '}${plan.selectionEligibility}.`,
        true,
      );
    if (!plan.valid) continue;
    for (const [index, gap] of plan.gapChanges.entries()) {
      if (gap.change !== 'NEW' && gap.change !== 'WORSENED') continue;
      const before = plan.baseline.accounts.find((a) => a.accountId === gap.accountId);
      const after = plan.postTransfer?.accounts.find((a) => a.accountId === gap.accountId);
      const breakdown =
        narrativeLanguage && before && after
          ? ` Obligation shortfall: ${intelligenceUsd(before.obligationShortfallCents)} to ${intelligenceUsd(after.obligationShortfallCents)}. Reserve deficiency: ${intelligenceUsd(before.reserveDeficiencyCents)} to ${intelligenceUsd(after.reserveDeficiencyCents)}.`
          : '';
      add(
        'NEW_GAP',
        scope,
        [`${path}.gapChanges.${index}`],
        `${label} ${gap.change === 'NEW' ? 'introduces' : 'worsens'} a gap at ${gap.accountId}, from ${intelligenceUsd(gap.beforeCents)} to ${intelligenceUsd(gap.afterCents)}.` +
          breakdown,
        true,
      );
    }
    if (plan.postTransfer?.totalFundingGapCents)
      add(
        'RESIDUAL_GAP',
        scope,
        [path + '.postTransfer'],
        `${label} leaves ${intelligenceUsd(plan.postTransfer.totalFundingGapCents)} across the portfolio, including ${intelligenceUsd(plan.postTransfer.totalObligationShortfallCents)} in obligation shortfalls and ${intelligenceUsd(plan.postTransfer.totalReserveDeficiencyCents)} in reserve deficiencies.`,
        true,
      );
    const change = plan.exposureChanges;
    if (
      change?.newlyExposed.receiptIds.length ||
      change?.preExistingRemaining.receiptIds.length ||
      change?.noLongerIdentified.receiptIds.length
    )
      add(
        'RECEIPT_EXPOSURE',
        scope,
        [path + '.exposureChanges'],
        `${label} identifies ${intelligenceUsd(change.newlyExposed.totalAmountCents)} in newly exposed expected receipts and ${intelligenceUsd(change.preExistingRemaining.totalAmountCents)} in pre-existing exposure still identified. It no longer identifies ${intelligenceUsd(change.noLongerIdentified.totalAmountCents)} of baseline exposure. Exposure is contingent.`,
        true,
      );
    if (
      change &&
      !change.newlyExposed.receiptIds.length &&
      !change.preExistingRemaining.receiptIds.length &&
      !change.noLongerIdentified.receiptIds.length
    )
      add(
        'RECEIPT_EXPOSURE',
        scope,
        [path + '.exposureChanges'],
        `${label} identifies no change in contingent receipt exposure.`,
      );
    if (!change && plan.baselineExposure.receipts.receiptIds.length)
      add(
        'RECEIPT_EXPOSURE',
        scope,
        [path + '.baselineExposure'],
        `Baseline contingent receipt exposure is ${intelligenceUsd(plan.baselineExposure.receipts.totalAmountCents)}. No post-transfer exposure was evaluated.`,
        true,
      );
    const exposure = plan.postTransferExposure;
    if (exposure?.dependencies.length && exposure.affectedMilestoneIds.length) {
      // The engine supplies active reachable edges. Only a terminal edge to a
      // receipt in its exposure set supports a receipt path.
      const reachesReceipt = exposure.dependencies.some(
        (edge) =>
          edge.fromNodeType === 'MILESTONE' &&
          edge.toNodeType === 'RECEIPT' &&
          exposure.affectedMilestoneIds.includes(edge.fromNodeId) &&
          exposure.receipts.receiptIds.includes(edge.toNodeId),
      );
      add(
        'DEPENDENCIES',
        scope,
        [path + '.postTransferExposure'],
        `${label} identifies potentially affected obligations linked by recorded dependencies to ${exposure.affectedMilestoneIds.length} affected milestone(s). ` +
          (reachesReceipt
            ? 'These paths also reach expected receipts with contingent exposure.'
            : 'No active path to an expected receipt was identified in this exposure.'),
      );
    }
    if (plan.findings.length)
      add(
        'RESTRICTION',
        scope,
        [path + '.findings'],
        `${label} findings: ${[...new Set(plan.findings.map((f) => f.code))].join(', ')}.`,
        true,
      );
  }
  if (facts.pendingEvidence.length)
    add(
      'EVIDENCE',
      'DECISION',
      ['pendingEvidence'],
      'Unresolved material evidence blocks selection. A human must review it.',
      true,
    );
  if (facts.alternatives?.donors.some((d) => d.exclusionReasons.length))
    add(
      'RESTRICTION',
      'DECISION',
      ['alternatives.donors'],
      'Some donors have restricted or insufficient capacity. The supporting facts list the reason by account.',
      true,
    );
  if (facts.alternatives?.uncertainties.length)
    add(
      'RESTRICTION',
      'DECISION',
      ['alternatives.uncertainties'],
      'The alternative search recorded uncertainties. Review their codes and affected entities.',
      true,
    );
  if (facts.invalidAlternativeIssues.length)
    add(
      'RESTRICTION',
      'DECISION',
      ['invalidAlternativeIssues'],
      'The alternative request was invalid under the saved engine result.',
      true,
    );
  if (facts.alternatives?.coverage === 'NO_PLAN_FOUND')
    add(
      'NO_ALTERNATIVE',
      'DECISION',
      ['alternatives'],
      'The engine found no feasible alternative for this destination under the recorded constraints.',
      true,
    );
  const comparison = facts.comparison;
  if (comparison && facts.alternatives) {
    const destination = facts.alternatives.destinationAccountId;
    const alternative = comparison.plan;
    const after = position(alternative, destination);
    const sameObjective =
      target === destination &&
      targetBefore &&
      targetAfter &&
      after &&
      targetBefore.fundingGapCents === facts.alternatives.targetGapCents &&
      after.fundingGapCents === comparison.residualTargetGapCents;
    const transferText = (plan: typeof proposal) =>
      plan.valid
        ? plan.transfers
            .map(
              (t) =>
                `${intelligenceUsd(t.amountCents)} from ${t.sourceAccountId} to ${t.destinationAccountId}`,
            )
            .join('; ')
        : '';
    const riskText = (label: string, plan: typeof proposal) => {
      if (!plan.valid || !plan.postTransfer || !plan.exposureChanges) return '';
      const increases = plan.gapChanges.filter(
        (g) => g.change === 'NEW' || g.change === 'WORSENED',
      );
      const noAdditionalShortfall = plan.postTransfer.accounts.every((account) =>
        plan.baseline.accounts.some(
          (before) =>
            before.accountId === account.accountId &&
            before.obligationShortfallCents >= account.obligationShortfallCents,
        ),
      );
      const gaps = increases.map((g) => {
        const before = plan.baseline.accounts.find((a) => a.accountId === g.accountId);
        const after = plan.postTransfer?.accounts.find((a) => a.accountId === g.accountId);
        return (
          `account ${g.accountId} gap ${intelligenceUsd(g.beforeCents)} to ${intelligenceUsd(g.afterCents)}` +
          (before && after
            ? ` (obligation shortfall ${intelligenceUsd(before.obligationShortfallCents)} to ${intelligenceUsd(after.obligationShortfallCents)}, reserve deficiency ${intelligenceUsd(before.reserveDeficiencyCents)} to ${intelligenceUsd(after.reserveDeficiencyCents)})`
            : '')
        );
      });
      return (
        `${label} ${gaps.length ? 'has new or worsened funding gaps: ' + gaps.join('; ') : 'introduces no new or worsened funding gaps'}. ` +
        `Newly exposed expected receipts: ${intelligenceUsd(plan.exposureChanges.newlyExposed.totalAmountCents)}. ` +
        (noAdditionalShortfall ? `${label} introduces no additional obligation shortfall. ` : '')
      );
    };
    const proposalTransfers = transferText(proposal);
    add(
      'COMPARISON',
      'COMPARISON',
      ['comparison', 'alternatives', 'proposal', 'objectiveAccountId'],
      (proposalTransfers ? `Proposal transfers: ${proposalTransfers}. ` : '') +
        `Stored alternative transfers: ${transferText(alternative)}. ` +
        `The stored alternative covers ${intelligenceUsd(comparison.fundedAmountCents)} of the ${intelligenceUsd(facts.alternatives.targetGapCents)} gap at account ${destination} and leaves ${intelligenceUsd(comparison.residualTargetGapCents)} at that target. ` +
        (sameObjective
          ? (targetBefore.fundingGapCents > 0 &&
            targetAfter.fundingGapCents === 0 &&
            after.fundingGapCents === 0
              ? `Both plans close the ${intelligenceUsd(targetBefore.fundingGapCents)} target gap at account ${destination}. `
              : `At the shared target the proposal leaves ${intelligenceUsd(targetAfter.fundingGapCents)} and the alternative leaves ${intelligenceUsd(after.fundingGapCents)}. `) +
            riskText('The proposal', proposal) +
            riskText('The alternative', alternative) +
            'Receipt exposure is contingent. '
          : 'The saved results do not establish a comparable funding objective for these plans. ') +
        `Alternative selection status: ${alternative.selectionEligibility}.`,
      true,
    );
    if (comparison.incrementalSoftReserveConsumptionCents)
      add(
        'RESERVE_USE',
        'COMPARISON',
        ['comparison.softReserveConsumption', 'comparison.incrementalSoftReserveConsumptionCents'],
        `The alternative consumes ${intelligenceUsd(comparison.incrementalSoftReserveConsumptionCents)} of soft reserve buffer.`,
        true,
      );
  }
  return claims;
}
