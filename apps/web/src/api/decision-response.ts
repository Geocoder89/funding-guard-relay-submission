import type {
  SavedDecision,
  DecisionDetail,
  SelectionResponse,
  StoredPlan,
} from '@funding-guard/contracts';
import type {
  Transfer,
  TransferEvaluation,
  DownstreamExposure,
  FundingAlternatives,
  FundingCandidate,
  DonorCapacity,
  FundingGapChange,
  SoftReserveConsumption,
} from '@funding-guard/domain';
import {
  object,
  record,
  text,
  boolean,
  cents,
  version,
  literal,
  nullable,
  array,
  strings,
  date,
  snapshot,
  funding,
  exposure,
  issue,
  finding,
} from './portfolio-response';
const id = (v: unknown) => typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(v);
const timestamp = (v: unknown) =>
  typeof v === 'string' && /^\d{4}-\d\d-\d\dT/.test(v) && Number.isFinite(Date.parse(v));
const transfer = object<Transfer>({
  sourceAccountId: id,
  destinationAccountId: id,
  amountCents: version,
});
const transfers = array(transfer);
const eligibility = literal('ELIGIBLE', 'REQUIRES_GAP_ACKNOWLEDGEMENT', 'BLOCKED');
const evidence = literal('CLEAR', 'UNRESOLVED_MATERIAL_EVIDENCE');
const receiptExposure = object({ receiptIds: strings, totalAmountCents: cents });
const validEvaluation = object<Extract<TransferEvaluation, { valid: true }>>({
  valid: literal(true),
  engineVersion: text,
  snapshotVersion: version,
  policyVersion: version,
  transfers,
  movement: literal('ALLOWED', 'PROHIBITED'),
  funding: literal('NO_GAPS', 'EXISTING_GAPS', 'NEW_OR_WORSENED_GAPS', 'NOT_EVALUATED'),
  evidence,
  selectionEligibility: eligibility,
  baseline: funding,
  baselineExposure: exposure,
  postTransfer: nullable(funding),
  postTransferExposure: nullable(exposure),
  exposureChanges: nullable(
    object({
      newlyExposed: receiptExposure,
      preExistingRemaining: receiptExposure,
      noLongerIdentified: receiptExposure,
    }),
  ),
  gapChanges: array(
    object<FundingGapChange>({
      accountId: id,
      beforeCents: cents,
      afterCents: cents,
      change: literal('NEW', 'WORSENED', 'IMPROVED', 'UNCHANGED'),
    }),
  ),
  findings: array(finding),
});
const invalid = object({
  valid: literal(false),
  issues: array(issue),
  selectionEligibility: literal('BLOCKED'),
});
const evaluation = (v: unknown): v is TransferEvaluation => invalid(v) || validEvaluation(v);
const candidate = object<FundingCandidate>({
  transfers,
  fundedAmountCents: cents,
  residualTargetGapCents: cents,
  incrementalSoftReserveConsumptionCents: cents,
  softReserveConsumption: array(
    object<SoftReserveConsumption>({
      accountId: id,
      beforeBufferCents: cents,
      afterBufferCents: cents,
      consumedCents: cents,
    }),
  ),
  evaluation: validEvaluation,
});
const coverage = literal('FULL_PLAN', 'PARTIAL_PLAN', 'NO_PLAN_FOUND', 'NO_FUNDING_NEEDED');
const validAlternatives = object<Extract<FundingAlternatives, { valid: true }>>({
  valid: literal(true),
  engineVersion: text,
  snapshotVersion: version,
  policyVersion: version,
  destinationAccountId: id,
  targetGapCents: cents,
  maximumFundableCents: cents,
  fundedAmountCents: cents,
  residualTargetGapCents: cents,
  coverage,
  status: literal(
    'FULL_PLAN',
    'PARTIAL_PLAN',
    'NO_PLAN_FOUND',
    'NO_FUNDING_NEEDED',
    'BLOCKED_BY_EVIDENCE',
  ),
  selectionEligibility: eligibility,
  baseline: funding,
  baselineExposure: exposure,
  uncertainties: array(finding),
  evidence,
  donors: array(
    object<DonorCapacity>({
      accountId: id,
      rawSurplusCents: cents,
      preferredCapacityCents: cents,
      permittedCapacityCents: cents,
      permittedPreferredCapacityCents: cents,
      exclusionReasons: array(
        literal(
          'OUTGOING_TRANSFERS_RESTRICTED',
          'TRANSFER_PERMISSION_MISSING',
          'TRANSFER_PERMISSION_DENIED',
          'INSUFFICIENT_SURPLUS',
        ),
      ),
    }),
  ),
  candidates: array(candidate),
  rejectedCandidates: array(object({ transfers, evaluation })),
});
const alternatives = (v: unknown) => invalid(v) || validAlternatives(v);
const saved = object<SavedDecision>({
  id,
  snapshotVersion: version,
  policyVersion: version,
  engineVersion: text,
  asOf: date,
  horizonEnd: date,
  recordedAt: timestamp,
  inputs: object({
    snapshot,
    request: object({ transfers, alternativeDestinationAccountId: nullable(id) }),
  }),
  results: object({
    original: evaluation,
    alternatives: nullable(alternatives),
    plans: array(
      object<StoredPlan>({ id, transfers, roles: array(literal('ORIGINAL', 'ALTERNATIVE')) }),
    ),
  }),
});
// Identity matching only: merge duplicate endpoint records using exact integer cents.
// No hash generation, financial simulation, permissions or ranking in the browser.
export function sameTransfers(a: readonly Transfer[], b: readonly Transfer[]): boolean {
  const grouped = (rows: readonly Transfer[]) => {
    const map = new Map<string, bigint>();
    for (const t of rows) {
      const key = JSON.stringify([t.sourceAccountId, t.destinationAccountId]);
      map.set(key, (map.get(key) ?? 0n) + BigInt(t.amountCents));
    }
    return map;
  };
  const x = grouped(a),
    y = grouped(b);
  return x.size === y.size && [...x].every(([key, value]) => y.get(key) === value);
}
export function storedPlan(
  decision: SavedDecision,
  rows: readonly Transfer[],
  role: 'ORIGINAL' | 'ALTERNATIVE',
): StoredPlan | undefined {
  const matches = decision.results.plans.filter(
    (p) => p.roles.includes(role) && sameTransfers(p.transfers, rows),
  );
  return matches.length === 1 ? matches[0] : undefined;
}
export function isSavedDecision(v: unknown): v is SavedDecision {
  if (!saved(v)) return false;
  const s = v.inputs.snapshot,
    a = v.results.alternatives,
    o = v.results.original;
  if (
    s.version !== v.snapshotVersion ||
    s.policy.version !== v.policyVersion ||
    s.asOf !== v.asOf ||
    s.horizonEnd !== v.horizonEnd ||
    v.inputs.request.transfers.length > 50
  )
    return false;
  const ids = new Set(s.accounts.map((x) => x.id));
  if (ids.size !== s.accounts.length) return false;
  const exposureIdentity = (e: DownstreamExposure) =>
    e.receipts.receiptIds.every((id) => s.expectedReceipts.some((r) => r.id === id)) &&
    e.potentiallyAffectedObligationIds.every((id) => s.obligations.some((o) => o.id === id)) &&
    e.affectedMilestoneIds.every((id) => s.milestones.some((m) => m.id === id)) &&
    e.dependencies.every((edge) =>
      s.dependencies.some(
        (d) =>
          d.id === edge.id &&
          d.fromNodeId === edge.fromNodeId &&
          d.toNodeId === edge.toNodeId &&
          d.fromNodeType === edge.fromNodeType &&
          d.toNodeType === edge.toNodeType,
      ),
    );
  const positionIdentity = (f: Extract<TransferEvaluation, { valid: true }>['baseline']) =>
    f.asOf === v.asOf &&
    f.horizonEnd === v.horizonEnd &&
    f.accounts.length === ids.size &&
    new Set(f.accounts.map((x) => x.accountId)).size === ids.size &&
    f.accounts.every((x) => ids.has(x.accountId));
  const consistent = (e: TransferEvaluation) =>
    !e.valid ||
    (e.snapshotVersion === v.snapshotVersion &&
      e.policyVersion === v.policyVersion &&
      e.engineVersion === v.engineVersion &&
      positionIdentity(e.baseline) &&
      exposureIdentity(e.baselineExposure) &&
      (e.postTransferExposure === null || exposureIdentity(e.postTransferExposure)) &&
      (e.movement === 'PROHIBITED'
        ? e.postTransfer === null &&
          e.postTransferExposure === null &&
          e.exposureChanges === null &&
          e.selectionEligibility === 'BLOCKED'
        : e.postTransfer !== null &&
          positionIdentity(e.postTransfer) &&
          e.postTransferExposure !== null &&
          e.exposureChanges !== null));
  if (!consistent(o) || (o.valid && !sameTransfers(o.transfers, v.inputs.request.transfers)))
    return false;
  if ((a === null) !== (v.inputs.request.alternativeDestinationAccountId === null)) return false;
  if (
    a?.valid &&
    (a.destinationAccountId !== v.inputs.request.alternativeDestinationAccountId ||
      a.snapshotVersion !== v.snapshotVersion ||
      a.policyVersion !== v.policyVersion ||
      a.engineVersion !== v.engineVersion ||
      !positionIdentity(a.baseline) ||
      !exposureIdentity(a.baselineExposure) ||
      !a.candidates.every(
        (c) => consistent(c.evaluation) && sameTransfers(c.transfers, c.evaluation.transfers),
      ) ||
      !a.rejectedCandidates.every((c) => consistent(c.evaluation)))
  )
    return false;
  const plans = v.results.plans;
  if (new Set(plans.map((p) => p.id)).size !== plans.length) return false;
  if (
    plans.some((p, i) =>
      plans.slice(i + 1).some((other) => sameTransfers(p.transfers, other.transfers)),
    )
  )
    return false;
  if (
    plans.some(
      (p) =>
        !p.transfers.length ||
        !p.roles.length ||
        new Set(p.roles).size !== p.roles.length ||
        p.transfers.some((t) => !ids.has(t.sourceAccountId) || !ids.has(t.destinationAccountId)) ||
        new Set(p.transfers.map((t) => JSON.stringify([t.sourceAccountId, t.destinationAccountId])))
          .size !== p.transfers.length,
    )
  )
    return false;
  if (o.valid && o.transfers.length && !storedPlan(v, o.transfers, 'ORIGINAL')) return false;
  if (a?.valid && a.candidates.some((c) => !storedPlan(v, c.transfers, 'ALTERNATIVE')))
    return false;
  return plans.every((p) =>
    p.roles.every((role) =>
      role === 'ORIGINAL'
        ? o.valid && sameTransfers(p.transfers, o.transfers)
        : a?.valid && a.candidates.some((c) => sameTransfers(p.transfers, c.transfers)),
    ),
  );
}
export const isSelectionResponse = object<SelectionResponse>({
  id,
  decisionId: id,
  planId: id,
  selectedAt: timestamp,
  acknowledgements: object({ residualPortfolioGaps: boolean }),
  simulated: literal(true),
});
export function isDecisionDetail(v: unknown): v is DecisionDetail {
  if (
    !record(v) ||
    !isSavedDecision(v['decision']) ||
    !object<DecisionDetail>({
      decision: isSavedDecision,
      selection: nullable(isSelectionResponse),
      current: object({ snapshotVersion: version, stale: boolean }),
    })(v)
  )
    return false;
  return (
    v.current.stale === (v.current.snapshotVersion !== v.decision.snapshotVersion) &&
    (!v.selection ||
      (v.selection.decisionId === v.decision.id &&
        v.decision.results.plans.some((p) => p.id === v.selection?.planId)))
  );
}
