/** Public values are serializable. Runtime validation, not a type alias, enforces cents. */
export type Cents = number;
export type IsoDate = string;
export type Currency = 'USD';

export interface Project {
  readonly id: string;
  readonly businessId: string;
}

export interface Account {
  readonly id: string;
  readonly businessId: string;
  readonly projectId: string | null;
  readonly currency: Currency;
  readonly asOf: IsoDate;
  readonly settledBalanceCents: Cents;
  readonly outgoingTransfersAllowed: boolean;
}

/** A snapshot contains one current, verified outstanding amount per obligation. */
export interface Obligation {
  readonly id: string;
  readonly businessId: string;
  readonly projectId: string;
  readonly fundingAccountId: string;
  readonly currency: Currency;
  readonly outstandingAmountCents: Cents;
  readonly dueDate: IsoDate | null;
  readonly status: 'OPEN' | 'PAID' | 'CANCELLED';
  readonly mandatory: boolean;
}

export interface Milestone {
  readonly id: string;
  readonly businessId: string;
  readonly projectId: string;
  readonly name: string;
  readonly targetDate: IsoDate | null;
  readonly status: 'PENDING' | 'IN_PROGRESS' | 'COMPLETED';
}

/** Direction is prerequisite -> dependent; completion satisfies incoming prerequisites. */
export type DependencyEdge = {
  readonly id: string;
  readonly businessId: string;
  readonly fromNodeId: string;
  readonly toNodeId: string;
  readonly relationship: 'COMPLETION_PREREQUISITE';
} & (
  | { readonly fromNodeType: 'OBLIGATION'; readonly toNodeType: 'MILESTONE' }
  | { readonly fromNodeType: 'MILESTONE'; readonly toNodeType: 'MILESTONE' | 'RECEIPT' }
);

/** Validated for integrity, but never included in settled funding calculations. */
export interface ExpectedReceipt {
  readonly id: string;
  readonly businessId: string;
  readonly projectId: string;
  readonly destinationAccountId: string;
  readonly currency: Currency;
  readonly amountCents: Cents;
  readonly expectedDate: IsoDate | null;
  readonly status: 'EXPECTED' | 'RECEIVED' | 'CANCELLED';
}

/** Only decision-relevant metadata. Extraction, provenance and reviews are later milestones. */
export interface EvidenceRisk {
  readonly id: string;
  readonly businessId: string;
  readonly matchedObligationId: string | null;
  readonly status: 'PENDING_REVIEW' | 'CONFIRMED' | 'DISMISSED';
  readonly material: boolean;
}

export interface AccountReserve {
  readonly accountId: string;
  readonly hardReserveCents: Cents;
  readonly softReserveCents: Cents;
}

export interface TransferPermission {
  readonly sourceAccountId: string;
  readonly destinationAccountId: string;
  readonly allowed: boolean;
}

export interface FundingPolicy {
  readonly businessId: string;
  readonly currency: Currency;
  readonly version: number;
  readonly reserves: readonly AccountReserve[];
  readonly transferPermissions: readonly TransferPermission[];
}

export interface FinancialSnapshot {
  readonly businessId: string;
  readonly currency: Currency;
  readonly version: number;
  readonly asOf: IsoDate;
  readonly horizonEnd: IsoDate;
  readonly projects: readonly Project[];
  readonly accounts: readonly Account[];
  readonly obligations: readonly Obligation[];
  readonly expectedReceipts: readonly ExpectedReceipt[];
  readonly milestones: readonly Milestone[];
  readonly dependencies: readonly DependencyEdge[];
  readonly evidence: readonly EvidenceRisk[];
  readonly policy: FundingPolicy;
}

export interface Transfer {
  readonly sourceAccountId: string;
  readonly destinationAccountId: string;
  readonly amountCents: Cents;
}

export interface TransferProposal {
  readonly transfers: readonly Transfer[];
}

export type ReasonCode =
  | 'INVALID_DEPENDENCY'
  | 'DUPLICATE_DEPENDENCY'
  | 'SELF_DEPENDENCY'
  | 'CYCLIC_DEPENDENCY'
  | 'INVALID_SHAPE'
  | 'INVALID_ID'
  | 'DUPLICATE_ID'
  | 'UNKNOWN_REFERENCE'
  | 'BUSINESS_MISMATCH'
  | 'UNSUPPORTED_CURRENCY'
  | 'INVALID_VERSION'
  | 'INVALID_DATE'
  | 'INVALID_HORIZON'
  | 'ACCOUNT_DATE_MISMATCH'
  | 'INVALID_STATUS'
  | 'INVALID_MONEY'
  | 'INVALID_DECIMAL_AMOUNT'
  | 'MONEY_OVERFLOW'
  | 'NEGATIVE_MONEY_RESULT'
  | 'MISSING_RESERVE_POLICY'
  | 'DUPLICATE_RESERVE_POLICY'
  | 'DUPLICATE_PERMISSION'
  | 'INVALID_PERMISSION'
  | 'EMPTY_PLAN'
  | 'INVALID_TRANSFER_AMOUNT'
  | 'SAME_ACCOUNT_TRANSFER'
  | 'OUTGOING_TRANSFERS_RESTRICTED'
  | 'TRANSFER_PERMISSION_MISSING'
  | 'TRANSFER_PERMISSION_DENIED'
  | 'CHAINED_TRANSFERS'
  | 'INSUFFICIENT_SETTLED_CASH'
  | 'HARD_RESERVE_BREACH'
  | 'UNKNOWN_OBLIGATION_DUE_DATE'
  | 'UNRESOLVED_MATERIAL_EVIDENCE'
  | 'BASELINE_FUNDING_GAP'
  | 'NEW_FUNDING_GAP'
  | 'WORSENED_FUNDING_GAP'
  | 'RESIDUAL_FUNDING_GAP';

export interface InputIssue {
  readonly code: ReasonCode;
  readonly path: string;
}

export interface Finding {
  readonly code: ReasonCode;
  readonly subjectId: string;
  readonly relatedId?: string;
}

export interface AccountFundingPosition {
  readonly accountId: string;
  readonly settledBalanceCents: Cents;
  readonly datedObligationsCents: Cents;
  readonly undatedObligationsCents: Cents;
  /** Includes undated open obligations conservatively; uncertainty still blocks selection. */
  readonly committedCents: Cents;
  readonly hardReserveCents: Cents;
  readonly softReserveCents: Cents;
  readonly requiredCents: Cents;
  readonly obligationShortfallCents: Cents;
  readonly reserveDeficiencyCents: Cents;
  readonly fundingGapCents: Cents;
  readonly rawSurplusCents: Cents;
  /** Funding-only preference capacity, before transfer permissions. */
  readonly preferredCapacityCents: Cents;
  readonly eligibleDestinationAccountIds: readonly string[];
  /** These capacities apply only to the listed destinations, not arbitrary accounts. */
  readonly transferableSurplusCents: Cents;
  readonly preferredTransferableCapacityCents: Cents;
  readonly includedObligationIds: readonly string[];
  readonly undatedObligationIds: readonly string[];
  readonly outsideHorizonObligationIds: readonly string[];
}

export interface PortfolioFunding {
  readonly asOf: IsoDate;
  readonly horizonEnd: IsoDate;
  readonly accounts: readonly AccountFundingPosition[];
  readonly totalSettledCents: Cents;
  readonly totalCommittedCents: Cents;
  readonly totalRequiredCents: Cents;
  /** Sum of account gaps, never netted against another account's surplus. */
  readonly totalFundingGapCents: Cents;
  readonly totalObligationShortfallCents: Cents;
  readonly totalReserveDeficiencyCents: Cents;
}

export interface InvalidInput {
  readonly valid: false;
  readonly issues: readonly InputIssue[];
  readonly selectionEligibility: 'BLOCKED';
}

export type SnapshotEvaluation =
  | InvalidInput
  | {
      readonly valid: true;
      readonly snapshot: FinancialSnapshot;
      readonly funding: PortfolioFunding;
      readonly uncertainties: readonly Finding[];
      readonly exposure: DownstreamExposure;
    };

/** Contingent exposure, never a predicted loss, delay or settled cash. */
export interface ReceiptExposure {
  readonly receiptIds: readonly string[];
  readonly totalAmountCents: Cents;
}

export interface DownstreamExposure {
  /** All positive included obligations on shortfall accounts; payment allocation is unknown. */
  readonly potentiallyAffectedObligationIds: readonly string[];
  readonly affectedMilestoneIds: readonly string[];
  readonly receipts: ReceiptExposure;
  /** Reachable active edges preserve converging paths for explanation. */
  readonly dependencies: readonly DependencyEdge[];
}

export interface ExposureChanges {
  readonly newlyExposed: ReceiptExposure;
  readonly preExistingRemaining: ReceiptExposure;
  readonly noLongerIdentified: ReceiptExposure;
}

export interface FundingGapChange {
  readonly accountId: string;
  readonly beforeCents: Cents;
  readonly afterCents: Cents;
  readonly change: 'NEW' | 'WORSENED' | 'IMPROVED' | 'UNCHANGED';
}

export type TransferEvaluation =
  | InvalidInput
  | {
      readonly valid: true;
      readonly engineVersion: string;
      readonly snapshotVersion: number;
      readonly policyVersion: number;
      readonly transfers: readonly Transfer[];
      readonly movement: 'ALLOWED' | 'PROHIBITED';
      readonly funding: 'NO_GAPS' | 'EXISTING_GAPS' | 'NEW_OR_WORSENED_GAPS' | 'NOT_EVALUATED';
      readonly evidence: 'CLEAR' | 'UNRESOLVED_MATERIAL_EVIDENCE';
      readonly selectionEligibility: 'ELIGIBLE' | 'REQUIRES_GAP_ACKNOWLEDGEMENT' | 'BLOCKED';
      readonly baseline: PortfolioFunding;
      readonly baselineExposure: DownstreamExposure;
      readonly postTransferExposure: DownstreamExposure | null;
      readonly exposureChanges: ExposureChanges | null;
      /** Null when movement is prohibited; no invalid or negative-balance simulation is returned. */
      readonly postTransfer: PortfolioFunding | null;
      readonly gapChanges: readonly FundingGapChange[];
      readonly findings: readonly Finding[];
    };

export interface FundingRequest {
  readonly destinationAccountId: string;
}

export type DonorExclusionReason =
  | 'OUTGOING_TRANSFERS_RESTRICTED'
  | 'TRANSFER_PERMISSION_MISSING'
  | 'TRANSFER_PERMISSION_DENIED'
  | 'INSUFFICIENT_SURPLUS';

export interface DonorCapacity {
  readonly accountId: string;
  readonly rawSurplusCents: Cents;
  readonly preferredCapacityCents: Cents;
  /** Destination-specific permitted capacity, zero when excluded. */
  readonly permittedCapacityCents: Cents;
  readonly permittedPreferredCapacityCents: Cents;
  readonly exclusionReasons: readonly DonorExclusionReason[];
}

export interface SoftReserveConsumption {
  readonly accountId: string;
  readonly beforeBufferCents: Cents;
  readonly afterBufferCents: Cents;
  readonly consumedCents: Cents;
}

export type FundingCoverage = 'NO_FUNDING_NEEDED' | 'FULL_PLAN' | 'PARTIAL_PLAN' | 'NO_PLAN_FOUND';
export type ValidTransferEvaluation = Extract<TransferEvaluation, { readonly valid: true }>;

export interface FundingCandidate {
  readonly transfers: readonly Transfer[];
  readonly fundedAmountCents: Cents;
  readonly residualTargetGapCents: Cents;
  readonly softReserveConsumption: readonly SoftReserveConsumption[];
  readonly incrementalSoftReserveConsumptionCents: Cents;
  /** Includes remaining portfolio gaps, receipt exposure, evidence and selection constraints. */
  readonly evaluation: ValidTransferEvaluation;
}

export type FundingAlternatives =
  | InvalidInput
  | {
      readonly valid: true;
      readonly engineVersion: string;
      readonly snapshotVersion: number;
      readonly policyVersion: number;
      readonly destinationAccountId: string;
      readonly targetGapCents: Cents;
      readonly maximumFundableCents: Cents;
      /** Coverage and selection below refer to the first ranked candidate, if any. */
      readonly fundedAmountCents: Cents;
      readonly residualTargetGapCents: Cents;
      readonly coverage: FundingCoverage;
      readonly status: FundingCoverage | 'BLOCKED_BY_EVIDENCE';
      /** BLOCKED when no candidate exists: there is nothing to select. */
      readonly selectionEligibility: ValidTransferEvaluation['selectionEligibility'];
      readonly baseline: PortfolioFunding;
      readonly baselineExposure: DownstreamExposure;
      readonly uncertainties: readonly Finding[];
      readonly evidence: ValidTransferEvaluation['evidence'];
      readonly donors: readonly DonorCapacity[];
      readonly candidates: readonly FundingCandidate[];
      /** Defensive diagnostics; failed revalidation never yields a recommended candidate. */
      readonly rejectedCandidates: readonly {
        readonly transfers: readonly Transfer[];
        readonly evaluation: TransferEvaluation;
      }[];
    };
