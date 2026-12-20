import { analyzeExposure, compareExposure } from './dependencies.js';
import { calculateFunding, sortFindings } from './funding.js';
import { checkedAdd, checkedSubtract, checkedSum } from './money.js';
import { evaluateSnapshot, inputFailure, parseProposal } from './validation.js';
import type { Finding, FundingGapChange, TransferEvaluation } from './types.js';

export const ENGINE_VERSION = 'm2b.0';

/** Pure diagnostic evaluation. Never selects, persists, reserves or moves money. */
export function evaluateTransfers(
  snapshotInput: unknown,
  proposalInput: unknown,
): TransferEvaluation {
  const validated = evaluateSnapshot(snapshotInput);
  if (!validated.valid) return validated;
  const { snapshot, funding: baseline, uncertainties, exposure: baselineExposure } = validated;
  try {
    const { transfers } = parseProposal(proposalInput, snapshot);
    // Accumulate against original balances; do not apply transfers sequentially.
    const outgoing = new Map<string, number>();
    const incoming = new Map<string, number>();
    for (const transfer of transfers) {
      outgoing.set(
        transfer.sourceAccountId,
        checkedAdd(outgoing.get(transfer.sourceAccountId) ?? 0, transfer.amountCents),
      );
      incoming.set(
        transfer.destinationAccountId,
        checkedAdd(incoming.get(transfer.destinationAccountId) ?? 0, transfer.amountCents),
      );
    }
    checkedSum(transfers.map((item) => item.amountCents));
    const prohibitions: Finding[] = [];
    for (const transfer of transfers) {
      const permission = snapshot.policy.transferPermissions.find(
        (item) =>
          item.sourceAccountId === transfer.sourceAccountId &&
          item.destinationAccountId === transfer.destinationAccountId,
      );
      if (!permission || !permission.allowed)
        prohibitions.push({
          code: permission ? 'TRANSFER_PERMISSION_DENIED' : 'TRANSFER_PERMISSION_MISSING',
          subjectId: transfer.sourceAccountId,
          relatedId: transfer.destinationAccountId,
        });
    }
    for (const account of snapshot.accounts) {
      const debit = outgoing.get(account.id) ?? 0;
      if (debit === 0) continue;
      if (incoming.has(account.id))
        prohibitions.push({ code: 'CHAINED_TRANSFERS', subjectId: account.id });
      if (!account.outgoingTransfersAllowed)
        prohibitions.push({ code: 'OUTGOING_TRANSFERS_RESTRICTED', subjectId: account.id });
      if (debit > account.settledBalanceCents) {
        prohibitions.push({ code: 'INSUFFICIENT_SETTLED_CASH', subjectId: account.id });
      } else {
        const reserve = snapshot.policy.reserves.find((item) => item.accountId === account.id);
        if (!reserve) throw new Error('Validated reserve missing');
        if (checkedSubtract(account.settledBalanceCents, debit) < reserve.hardReserveCents) {
          prohibitions.push({ code: 'HARD_RESERVE_BREACH', subjectId: account.id });
        }
      }
    }
    const findings: Finding[] = [
      ...uncertainties,
      ...baseline.accounts
        .filter((item) => item.fundingGapCents > 0)
        .map((item): Finding => ({ code: 'BASELINE_FUNDING_GAP', subjectId: item.accountId })),
    ];
    const common = {
      valid: true as const,
      engineVersion: ENGINE_VERSION,
      snapshotVersion: snapshot.version,
      policyVersion: snapshot.policy.version,
      transfers,
      baseline,
      baselineExposure,
      evidence: uncertainties.some((item) => item.code === 'UNRESOLVED_MATERIAL_EVIDENCE')
        ? ('UNRESOLVED_MATERIAL_EVIDENCE' as const)
        : ('CLEAR' as const),
    };
    if (prohibitions.length)
      return {
        ...common,
        movement: 'PROHIBITED',
        funding: 'NOT_EVALUATED',
        selectionEligibility: 'BLOCKED',
        postTransfer: null,
        postTransferExposure: null,
        exposureChanges: null,
        gapChanges: [],
        findings: sortFindings([...findings, ...prohibitions]),
      };
    const postTransfer = calculateFunding({
      ...snapshot,
      accounts: snapshot.accounts.map((account) => ({
        ...account,
        settledBalanceCents: checkedAdd(
          checkedSubtract(account.settledBalanceCents, outgoing.get(account.id) ?? 0),
          incoming.get(account.id) ?? 0,
        ),
      })),
    });
    if (baseline.totalSettledCents !== postTransfer.totalSettledCents)
      throw new Error('Internal transfer conservation failure');
    const gapChanges: FundingGapChange[] = baseline.accounts.map((before, index) => {
      const after = postTransfer.accounts[index];
      if (!after || after.accountId !== before.accountId)
        throw new Error('Canonical account order changed');
      const beforeCents = before.fundingGapCents;
      const afterCents = after.fundingGapCents;
      const change =
        afterCents > beforeCents
          ? beforeCents === 0
            ? 'NEW'
            : 'WORSENED'
          : afterCents < beforeCents
            ? 'IMPROVED'
            : 'UNCHANGED';
      if (change === 'NEW' || change === 'WORSENED')
        findings.push({
          code: change === 'NEW' ? 'NEW_FUNDING_GAP' : 'WORSENED_FUNDING_GAP',
          subjectId: before.accountId,
        });
      if (afterCents > 0)
        findings.push({ code: 'RESIDUAL_FUNDING_GAP', subjectId: before.accountId });
      return { accountId: before.accountId, beforeCents, afterCents, change };
    });
    const worsened = gapChanges.some((item) => item.change === 'NEW' || item.change === 'WORSENED');
    const remaining = postTransfer.totalFundingGapCents > 0;
    const postTransferExposure = analyzeExposure(snapshot, postTransfer);
    return {
      ...common,
      movement: 'ALLOWED',
      funding: worsened ? 'NEW_OR_WORSENED_GAPS' : remaining ? 'EXISTING_GAPS' : 'NO_GAPS',
      selectionEligibility:
        worsened || uncertainties.length > 0
          ? 'BLOCKED'
          : remaining
            ? 'REQUIRES_GAP_ACKNOWLEDGEMENT'
            : 'ELIGIBLE',
      postTransfer,
      postTransferExposure,
      exposureChanges: compareExposure(snapshot, baselineExposure, postTransferExposure),
      gapChanges,
      findings: sortFindings(findings),
    };
  } catch (error) {
    return inputFailure(error, 'proposal.aggregates');
  }
}
