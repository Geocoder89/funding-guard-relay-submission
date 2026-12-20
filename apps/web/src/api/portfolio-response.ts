import type { PortfolioResponse } from '@funding-guard/contracts';
import type {
  AccountFundingPosition,
  FinancialSnapshot,
  PortfolioFunding,
  DownstreamExposure,
  DependencyEdge,
  Finding,
  InputIssue,
} from '@funding-guard/domain';

// Transport shape checks only. Never recalculate, normalize or replace financial results.
type Check = (value: unknown) => boolean;
export function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
export function object<T>(fields: { [K in keyof T]-?: Check }): (value: unknown) => value is T {
  return (value): value is T =>
    record(value) && Object.entries<Check>(fields).every(([key, check]) => check(value[key]));
}
export const text: Check = (v) => typeof v === 'string' && v.length > 0 && v.length <= 2000;
export const boolean: Check = (v) => typeof v === 'boolean';
export const cents: Check = (v) => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
export const version: Check = (v) => cents(v) && (v as number) > 0;
export const literal =
  (...values: unknown[]): Check =>
  (v) =>
    values.includes(v);
export const nullable =
  (check: Check): Check =>
  (v) =>
    v === null || check(v);
export const optional =
  (check: Check): Check =>
  (v) =>
    v === undefined || check(v);
export const array =
  (check: Check): Check =>
  (v) =>
    Array.isArray(v) && v.every(check);
export const strings = array(text);
export const date: Check = (v) => {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const parsed = new Date(`${v}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === v;
};
const scoped = { id: text, businessId: text };
const edge = object<DependencyEdge>({
  ...scoped,
  fromNodeId: text,
  toNodeId: text,
  fromNodeType: literal('OBLIGATION', 'MILESTONE'),
  toNodeType: literal('MILESTONE', 'RECEIPT'),
  relationship: literal('COMPLETION_PREREQUISITE'),
});
export const snapshot = object<FinancialSnapshot>({
  businessId: text,
  currency: literal('USD'),
  version,
  asOf: date,
  horizonEnd: date,
  projects: array(object<FinancialSnapshot['projects'][number]>(scoped)),
  accounts: array(
    object<FinancialSnapshot['accounts'][number]>({
      ...scoped,
      projectId: nullable(text),
      currency: literal('USD'),
      asOf: date,
      settledBalanceCents: cents,
      outgoingTransfersAllowed: boolean,
    }),
  ),
  obligations: array(
    object<FinancialSnapshot['obligations'][number]>({
      ...scoped,
      projectId: text,
      fundingAccountId: text,
      currency: literal('USD'),
      outstandingAmountCents: cents,
      dueDate: nullable(date),
      status: literal('OPEN', 'PAID', 'CANCELLED'),
      mandatory: boolean,
    }),
  ),
  expectedReceipts: array(
    object<FinancialSnapshot['expectedReceipts'][number]>({
      ...scoped,
      projectId: text,
      destinationAccountId: text,
      currency: literal('USD'),
      amountCents: cents,
      expectedDate: nullable(date),
      status: literal('EXPECTED', 'RECEIVED', 'CANCELLED'),
    }),
  ),
  milestones: array(
    object<FinancialSnapshot['milestones'][number]>({
      ...scoped,
      projectId: text,
      name: text,
      targetDate: nullable(date),
      status: literal('PENDING', 'IN_PROGRESS', 'COMPLETED'),
    }),
  ),
  dependencies: array(edge),
  evidence: array(
    object<FinancialSnapshot['evidence'][number]>({
      ...scoped,
      matchedObligationId: nullable(text),
      status: literal('PENDING_REVIEW', 'CONFIRMED', 'DISMISSED'),
      material: boolean,
    }),
  ),
  policy: object<FinancialSnapshot['policy']>({
    businessId: text,
    currency: literal('USD'),
    version,
    reserves: array(
      object<FinancialSnapshot['policy']['reserves'][number]>({
        accountId: text,
        hardReserveCents: cents,
        softReserveCents: cents,
      }),
    ),
    transferPermissions: array(
      object<FinancialSnapshot['policy']['transferPermissions'][number]>({
        sourceAccountId: text,
        destinationAccountId: text,
        allowed: boolean,
      }),
    ),
  }),
});
const position = object<AccountFundingPosition>({
  accountId: text,
  settledBalanceCents: cents,
  datedObligationsCents: cents,
  undatedObligationsCents: cents,
  committedCents: cents,
  hardReserveCents: cents,
  softReserveCents: cents,
  requiredCents: cents,
  obligationShortfallCents: cents,
  reserveDeficiencyCents: cents,
  fundingGapCents: cents,
  rawSurplusCents: cents,
  preferredCapacityCents: cents,
  transferableSurplusCents: cents,
  preferredTransferableCapacityCents: cents,
  eligibleDestinationAccountIds: strings,
  includedObligationIds: strings,
  undatedObligationIds: strings,
  outsideHorizonObligationIds: strings,
});
export const funding = object<PortfolioFunding>({
  asOf: date,
  horizonEnd: date,
  accounts: array(position),
  totalSettledCents: cents,
  totalCommittedCents: cents,
  totalRequiredCents: cents,
  totalFundingGapCents: cents,
  totalObligationShortfallCents: cents,
  totalReserveDeficiencyCents: cents,
});
export const exposure = object<DownstreamExposure>({
  potentiallyAffectedObligationIds: strings,
  affectedMilestoneIds: strings,
  receipts: object<DownstreamExposure['receipts']>({
    receiptIds: strings,
    totalAmountCents: cents,
  }),
  dependencies: array(edge),
});
export const issue = object<InputIssue>({ code: text, path: text });
export const finding = object<Finding>({ code: text, subjectId: text, relatedId: optional(text) });
const evaluation: Check = (v) =>
  record(v) &&
  (v['valid'] === false
    ? v['selectionEligibility'] === 'BLOCKED' && array(issue)(v['issues'])
    : v['valid'] === true &&
      snapshot(v['snapshot']) &&
      funding(v['funding']) &&
      exposure(v['exposure']) &&
      array(finding)(v['uncertainties']));
const portfolio = object<PortfolioResponse>({
  extractionMode: optional(literal('DISABLED', 'MOCK', 'BEDROCK')),
  snapshot,
  evaluation,
  obligationRevisions: array(
    object<PortfolioResponse['obligationRevisions'][number]>({
      obligationId: text,
      currentRevisionId: text,
    }),
  ),
});
export function isPortfolioResponse(value: unknown): value is PortfolioResponse {
  if (!portfolio(value)) return false;
  if (!value.evaluation.valid) return true;
  const s = value.snapshot;
  const e = value.evaluation;
  // Identity/freshness consistency, not financial validation. Prevent mixed response versions.
  const ids = new Set(s.accounts.map((a) => a.id));
  return (
    e.snapshot.version === s.version &&
    e.snapshot.businessId === s.businessId &&
    e.snapshot.policy.version === s.policy.version &&
    e.snapshot.asOf === s.asOf &&
    e.snapshot.horizonEnd === s.horizonEnd &&
    e.funding.asOf === s.asOf &&
    e.funding.horizonEnd === s.horizonEnd &&
    ids.size === s.accounts.length &&
    e.funding.accounts.length === ids.size &&
    new Set(e.funding.accounts.map((a) => a.accountId)).size === ids.size &&
    e.funding.accounts.every((a) => ids.has(a.accountId))
  );
}
