import { z } from 'zod';
import { isCalendarDate } from '@funding-guard/domain';
import type {
  FinancialSnapshot,
  SnapshotEvaluation,
  TransferEvaluation,
  FundingAlternatives,
  Transfer,
} from '@funding-guard/domain';

export const idSchema = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/)
  .max(64);
export const versionSchema = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
export const centsSchema = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
export const dateSchema = z.string().length(10).refine(isCalendarDate);
const reasonSchema = z.string().trim().min(1).max(2000);
export const transferSchema = z.strictObject({
  sourceAccountId: idSchema,
  destinationAccountId: idSchema,
  amountCents: centsSchema.refine((n) => n > 0),
});
export const evaluationRequestSchema = z.strictObject({
  transfers: z.array(transferSchema).max(50),
  alternativeDestinationAccountId: idSchema.nullable(),
});
export const selectionRequestSchema = z.strictObject({
  planId: idSchema,
  expectedSnapshotVersion: versionSchema,
  acknowledgements: z.strictObject({ residualPortfolioGaps: z.boolean() }),
});
export const idempotencyKeySchema = z
  .string()
  .min(1)
  .max(200)
  .regex(/^[A-Za-z0-9_-]+$/);
export const observationSchema = z.strictObject({
  candidateObligationId: idSchema.nullable(),
  comparedRevisionId: idSchema.nullable(),
  amountCents: centsSchema.nullable(),
  amountMeaning: z.enum(['OUTSTANDING_BALANCE', 'INVOICE_TOTAL', 'CHANGE', 'PAYMENT', 'UNKNOWN']),
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .nullable(),
  dueDate: dateSchema.nullable(),
  excerpt: z.string().min(1).max(4000).nullable(),
  ambiguities: z.array(z.string().trim().min(1).max(300)).max(20),
});
// UTF-16 offsets match JavaScript slice; byte limits apply to encoded wire text.
export const extractionSchemaVersion = 'observation-v1' as const;
export const extractionPromptVersion = 'source-report-v1' as const;
export const extractionOutputBytes = 16_384;
const plainText = (max: number) =>
  z
    .string()
    .min(1)
    .max(max)
    .refine((text) => !text.includes('\0') && !/\p{Surrogate}/u.test(text));
const byteLength = (value: string) => new TextEncoder().encode(value).length;
export const extractionRequestSchema = z.strictObject({
  expectedProvider: z.enum(['MOCK', 'BEDROCK']),
  expectedSnapshotVersion: versionSchema,
  sourceType: z.enum(['MANUAL_NOTE', 'SUPPLIER_EMAIL', 'INVOICE']),
  sourceReference: plainText(500)
    .refine((s) => s.trim().length > 0)
    .transform((s) => s.trim()),
  originalText: plainText(8000).refine((s) => s.trim().length > 0 && byteLength(s) <= 8000),
  observedAt: z.iso.datetime({ offset: true }),
});
const notes = z.array(plainText(300)).max(12);
export const candidateSchema = z.strictObject({
  candidateObligationId: idSchema.nullable(),
  candidateProjectId: idSchema.nullable(),
  reportedAmountText: plainText(32).nullable(),
  amountCents: centsSchema.nullable(),
  amountMeaning: observationSchema.shape.amountMeaning,
  currency: observationSchema.shape.currency,
  dueDate: dateSchema.nullable(),
  spans: z
    .array(
      z.strictObject({
        start: z.int().min(0).max(7999),
        end: z.int().min(1).max(8000),
        text: plainText(2000),
      }),
    )
    .min(1)
    .max(6),
  missingFields: notes,
  ambiguities: notes,
});
export const extractionOutputSchema = z.strictObject({
  schemaVersion: z.literal(extractionSchemaVersion),
  candidates: z.array(candidateSchema).max(3),
  ambiguities: notes,
});
export const excerptSchemaVersion = 'observation-excerpts-v2' as const;
export const excerptPromptVersion = 'source-report-v4' as const;
export const excerptOutputSchema = extractionOutputSchema.extend({
  schemaVersion: z.literal(excerptSchemaVersion),
  candidates: z
    .array(
      candidateSchema.omit({ spans: true }).extend({
        excerpts: z.array(plainText(2000)).min(1).max(6),
      }),
    )
    .max(3),
});
const contextRecoverySchema = z
  .strictObject({
    version: z.literal('shared-bill-context-v1'),
    candidateIndex: z.int().min(0).max(2),
    obligationId: idSchema,
    start: z.int().min(0).max(7999),
    end: z.int().min(1).max(8000),
  })
  .refine(({ start, end }) => end > start);
export type ExtractionContextRecovery = z.infer<typeof contextRecoverySchema>;
export const extractionMetadataSchema = z
  .strictObject({
    origin: z.enum(['MOCK', 'BEDROCK']),
    model: plainText(160).nullable(),
    configuredProfile: plainText(160).optional(),
    transport: z
      .union([
        // Historical Mantle observations predate request-byte measurements.
        z.strictObject({
          stopReason: plainText(64),
          latencyMs: z.int().nonnegative().nullable(),
          preflightTokens: z.int().positive(),
        }),
        z
          .strictObject({
            stopReason: plainText(64).nullable(),
            latencyMs: z.int().nonnegative().nullable(),
            requestBytes: z.int().positive(),
            preflightMethod: z.enum(['local-bytes', 'mantle', 'approved-risk-envelope']),
            preflightTokens: z.int().positive().nullable(),
          })
          .refine((t) => t.preflightMethod === 'mantle' || t.preflightTokens === null),
      ])
      .optional(),
    promptVersion: z.enum([
      extractionPromptVersion,
      'source-report-v2',
      'source-report-v3',
      excerptPromptVersion,
    ]),
    schemaVersion: z.enum([extractionSchemaVersion, excerptSchemaVersion]),
    expectedSnapshotVersion: versionSchema,
    startedAt: z.iso.datetime(),
    finishedAt: z.iso.datetime(),
    latencyMs: z.int().nonnegative(),
    inputTokens: z.int().nonnegative().nullable(),
    outputTokens: z.int().nonnegative().nullable(),
    outcome: z.enum([
      'EXTRACTED',
      'NEEDS_RESOLUTION',
      'INVALID_OUTPUT',
      'OUTPUT_LIMIT',
      'TIMEOUT',
      'THROTTLED',
      'UNAVAILABLE',
      'CONTEXT_LIMIT',
    ]),
    findings: notes,
    validated: extractionOutputSchema.nullable(),
    contextRecovery: contextRecoverySchema.optional(),
  })
  .refine((metadata) => {
    const recovery = metadata.contextRecovery;
    if (!recovery) return true;
    const candidate = metadata.validated?.candidates[recovery.candidateIndex];
    return (
      metadata.origin === 'BEDROCK' &&
      metadata.schemaVersion === excerptSchemaVersion &&
      metadata.outcome === 'NEEDS_RESOLUTION' &&
      candidate?.candidateObligationId === recovery.obligationId &&
      candidate.amountMeaning === 'OUTSTANDING_BALANCE' &&
      candidate.spans.some(({ start, end }) => start === recovery.start && end === recovery.end)
    );
  }, 'Context attribution must identify a validated Bedrock candidate span');
export const extractionProvenanceSchema = z.strictObject({
  metadata: extractionMetadataSchema,
  rawOutput: z
    .string()
    .max(extractionOutputBytes)
    .refine((s) => byteLength(s) <= extractionOutputBytes)
    .nullable(),
});
export type ExtractionRequest = z.infer<typeof extractionRequestSchema>;
export type ExtractionOutput = z.infer<typeof extractionOutputSchema>;
export type ExtractionCandidate = z.infer<typeof candidateSchema>;
export type ExtractionProvenance = z.infer<typeof extractionProvenanceSchema>;
export const evidenceRequestSchema = z
  .strictObject({
    expectedSnapshotVersion: versionSchema,
    sourceType: z.enum(['MANUAL_NOTE', 'SUPPLIER_EMAIL', 'INVOICE']),
    sourceReference: z.string().trim().min(1).max(500),
    originalText: z.string().min(1).max(32000),
    observedAt: z.iso.datetime({ offset: true }),
    observation: observationSchema,
  })
  .refine((r) => r.observation.excerpt === null || r.originalText.includes(r.observation.excerpt), {
    message: 'Excerpt must occur in original source',
    path: ['observation', 'excerpt'],
  });
const reviewBase = {
  expectedSnapshotVersion: versionSchema,
  expectedRevisionId: idSchema.nullable(),
  reason: reasonSchema,
};
export const reviewRequestSchema = z.discriminatedUnion('action', [
  z.strictObject({ ...reviewBase, action: z.literal('DISMISS') }),
  z.strictObject({
    ...reviewBase,
    action: z.literal('CONFIRM'),
    correction: z.strictObject({
      obligationId: idSchema,
      currency: z.literal('USD'),
      amountMeaning: z.literal('OUTSTANDING_BALANCE'),
      outstandingAmountCents: centsSchema,
      dueDate: dateSchema,
      mandatory: z.boolean().optional(),
    }),
  }),
]);
// Keyset pagination: timestamp + id, descending. A cursor must supply both components.
export const historyQuerySchema = z
  .strictObject({
    limit: z.coerce.number().int().min(1).max(50).default(20),
    beforeAt: z.iso.datetime().optional(),
    beforeId: idSchema.optional(),
  })
  .refine((q) => Boolean(q.beforeAt) === Boolean(q.beforeId));
export type EvaluationRequest = z.infer<typeof evaluationRequestSchema>;
export type SelectionRequest = z.infer<typeof selectionRequestSchema>;
export type EvidenceRequest = z.infer<typeof evidenceRequestSchema>;
export type ReviewRequest = z.infer<typeof reviewRequestSchema>;
export type HistoryQuery = z.infer<typeof historyQuerySchema>;
export interface StoredPlan {
  id: string;
  transfers: readonly Transfer[];
  roles: ('ORIGINAL' | 'ALTERNATIVE')[];
}
export interface DecisionInputs {
  snapshot: FinancialSnapshot;
  request: EvaluationRequest;
}
export interface DecisionResults {
  original: TransferEvaluation;
  alternatives: FundingAlternatives | null;
  plans: StoredPlan[];
}
export interface SelectionResponse {
  id: string;
  decisionId: string;
  planId: string;
  selectedAt: string;
  acknowledgements: SelectionRequest['acknowledgements'];
  simulated: true;
}
export interface SavedDecision {
  id: string;
  snapshotVersion: number;
  policyVersion: number;
  engineVersion: string;
  asOf: string;
  horizonEnd: string;
  recordedAt: string;
  inputs: DecisionInputs;
  results: DecisionResults;
}
export interface DecisionDetail {
  decision: SavedDecision;
  selection: SelectionResponse | null;
  current: { snapshotVersion: number; stale: boolean };
}
export interface EvidenceResponse {
  id: string;
  extraction?: ExtractionProvenance;
  sourceType: string;
  sourceReference: string;
  originalText: string;
  observedAt: string;
  recordedAt: string;
  observation: z.infer<typeof observationSchema>;
  status: 'PENDING_REVIEW' | 'CONFIRMED' | 'DISMISSED';
  material: boolean;
  matchedObligationId: string | null;
  comparedRevisionId: string | null;
  humanCorrections: ReviewRequest | null;
  reviewReason: string | null;
  reviewedAt: string | null;
  resultingRevisionId: string | null;
}
export interface EvidenceMutationResponse {
  evidence: EvidenceResponse;
  snapshotVersion: number;
}
export interface PortfolioResponse {
  extractionMode?: 'DISABLED' | 'MOCK' | 'BEDROCK';
  obligationRevisions: { obligationId: string; currentRevisionId: string }[];
  snapshot: FinancialSnapshot;
  evaluation: SnapshotEvaluation;
}
export interface HistoryResponse<T> {
  items: T[];
  next: { beforeAt: string; beforeId: string } | null;
}
export interface ErrorResponse {
  error: { code: string; correlationId: string };
}

export { ZodError } from 'zod';

export const intelligenceRequestSchema = z.strictObject({
  expectedSnapshotVersion: versionSchema,
  comparisonPlanId: idSchema.optional(),
});
export const intelligenceVersion = 'decision-intelligence-v1' as const;
export const intelligenceOutputSchema = z.strictObject({
  version: z.literal(intelligenceVersion),
  focus: z.enum(['PROPOSAL', 'COMPARISON']),
  claimIds: z.array(idSchema).min(1).max(12),
});
export type IntelligenceOrdering = z.infer<typeof intelligenceOutputSchema>;

// Public response versioning is independent of the provider ordering protocol.
export const intelligenceResponseVersion = 'decision-intelligence-response-v1' as const;
const entityId = z.string().min(1);
const intelligencePlanId = idSchema.regex(/^[a-f0-9]{64}$/);
const entityIds = z.array(entityId);
const codes = z.array(z.string().min(1));
const fundingPosition = z.strictObject({
  accountId: entityId,
  fundingGapCents: centsSchema,
  obligationShortfallCents: centsSchema,
  reserveDeficiencyCents: centsSchema,
  includedObligationIds: entityIds,
});
const intelligenceFunding = z.strictObject({
  accounts: z.array(fundingPosition),
  totalFundingGapCents: centsSchema,
  totalObligationShortfallCents: centsSchema,
  totalReserveDeficiencyCents: centsSchema,
});
const intelligenceReceipts = z.strictObject({
  receiptIds: entityIds,
  totalAmountCents: centsSchema,
});
const edgeIdentity = { id: entityId, fromNodeId: entityId, toNodeId: entityId };
const intelligenceExposure = z.strictObject({
  potentiallyAffectedObligationIds: entityIds,
  affectedMilestoneIds: entityIds,
  receipts: intelligenceReceipts,
  receiptDetails: z.array(
    z.strictObject({
      id: entityId,
      destinationAccountId: entityId,
      amountCents: centsSchema,
      expectedDate: dateSchema.nullable(),
    }),
  ),
  dependencies: z.array(
    z.union([
      z.strictObject({
        ...edgeIdentity,
        fromNodeType: z.literal('OBLIGATION'),
        toNodeType: z.literal('MILESTONE'),
      }),
      z.strictObject({
        ...edgeIdentity,
        fromNodeType: z.literal('MILESTONE'),
        toNodeType: z.enum(['MILESTONE', 'RECEIPT']),
      }),
    ]),
  ),
});
const intelligenceFindings = z.array(
  z.strictObject({ code: z.string().min(1), subjectId: entityId, relatedId: entityId.optional() }),
);
const intelligencePlan = z.discriminatedUnion('valid', [
  z.strictObject({
    valid: z.literal(false),
    planId: z.null(),
    selectionEligibility: z.literal('BLOCKED'),
    issues: codes,
  }),
  z.strictObject({
    valid: z.literal(true),
    planId: intelligencePlanId.nullable(),
    transfers: z.array(transferSchema),
    movement: z.enum(['ALLOWED', 'PROHIBITED']),
    funding: z.enum(['NO_GAPS', 'EXISTING_GAPS', 'NEW_OR_WORSENED_GAPS', 'NOT_EVALUATED']),
    evidence: z.enum(['CLEAR', 'UNRESOLVED_MATERIAL_EVIDENCE']),
    selectionEligibility: z.enum(['ELIGIBLE', 'REQUIRES_GAP_ACKNOWLEDGEMENT', 'BLOCKED']),
    baseline: intelligenceFunding,
    postTransfer: intelligenceFunding.nullable(),
    baselineExposure: intelligenceExposure,
    postTransferExposure: intelligenceExposure.nullable(),
    exposureChanges: z
      .strictObject({
        newlyExposed: intelligenceReceipts,
        preExistingRemaining: intelligenceReceipts,
        noLongerIdentified: intelligenceReceipts,
      })
      .nullable(),
    gapChanges: z.array(
      z.strictObject({
        accountId: entityId,
        beforeCents: centsSchema,
        afterCents: centsSchema,
        change: z.enum(['NEW', 'WORSENED', 'IMPROVED', 'UNCHANGED']),
      }),
    ),
    findings: intelligenceFindings,
  }),
]);
const intelligenceFactsSchema = z.strictObject({
  decisionId: idSchema,
  snapshotVersion: versionSchema,
  policyVersion: versionSchema,
  engineVersion: z.string().min(1),
  asOf: dateSchema,
  horizonEnd: dateSchema,
  currency: z.literal('USD'),
  objectiveAccountId: entityId.nullable(),
  invalidAlternativeIssues: codes,
  proposal: intelligencePlan,
  comparison: z
    .strictObject({
      plan: intelligencePlan,
      fundedAmountCents: centsSchema,
      residualTargetGapCents: centsSchema,
      incrementalSoftReserveConsumptionCents: centsSchema,
      softReserveConsumption: z.array(
        z.strictObject({
          accountId: entityId,
          beforeBufferCents: centsSchema,
          afterBufferCents: centsSchema,
          consumedCents: centsSchema,
        }),
      ),
    })
    .nullable(),
  alternatives: z
    .strictObject({
      destinationAccountId: entityId,
      targetGapCents: centsSchema,
      maximumFundableCents: centsSchema,
      coverage: z.enum(['NO_FUNDING_NEEDED', 'FULL_PLAN', 'PARTIAL_PLAN', 'NO_PLAN_FOUND']),
      donors: z.array(
        z.strictObject({
          accountId: entityId,
          rawSurplusCents: centsSchema,
          preferredCapacityCents: centsSchema,
          permittedCapacityCents: centsSchema,
          permittedPreferredCapacityCents: centsSchema,
          exclusionReasons: z.array(
            z.enum([
              'OUTGOING_TRANSFERS_RESTRICTED',
              'TRANSFER_PERMISSION_MISSING',
              'TRANSFER_PERMISSION_DENIED',
              'INSUFFICIENT_SURPLUS',
            ]),
          ),
        }),
      ),
      uncertainties: intelligenceFindings,
    })
    .nullable(),
  pendingEvidence: z.array(z.strictObject({ id: entityId, obligationId: entityId.nullable() })),
});
const intelligenceSection = z.strictObject({
  id: intelligencePlanId,
  scope: z.enum(['PROPOSAL', 'COMPARISON', 'DECISION']),
  planId: intelligencePlanId.nullable(),
  kind: z.enum([
    'OBJECTIVE',
    'NEW_GAP',
    'RECEIPT_EXPOSURE',
    'DEPENDENCIES',
    'COMPARISON',
    'RESIDUAL_GAP',
    'RESERVE_USE',
    'RESTRICTION',
    'EVIDENCE',
    'NO_ALTERNATIVE',
  ]),
  factPaths: z.array(z.string().min(1)).min(1),
  mandatory: z.boolean(),
  text: z.string().min(1),
});
export const intelligenceFallbackReasonSchema = z.enum([
  'PROVIDER_DISABLED',
  'PROVIDER_BUSY',
  'INPUT_LIMIT',
  'INVALID_OUTPUT',
  'PROVIDER_TIMEOUT',
  'PROVIDER_UNAVAILABLE',
  'PROVIDER_QUOTA',
  'PROVIDER_PREVIOUS_ATTEMPT',
]);
const intelligenceResponseFields = {
  decisionId: idSchema,
  snapshotVersion: versionSchema,
  comparisonPlanId: intelligencePlanId.nullable(),
  version: z.literal(intelligenceResponseVersion),
  sections: z.array(intelligenceSection).min(1),
  facts: intelligenceFactsSchema,
  mandatoryWarnings: z.array(intelligenceSection.extend({ mandatory: z.literal(true) })),
  limitations: z.array(z.string().min(1)).min(1),
};
export const intelligenceResponseSchema = z
  .discriminatedUnion('origin', [
    z.strictObject({
      ...intelligenceResponseFields,
      origin: z.enum(['MOCK', 'BEDROCK']),
      focus: intelligenceOutputSchema.shape.focus,
      fallbackReason: z.null(),
    }),
    z.strictObject({
      ...intelligenceResponseFields,
      origin: z.literal('DETERMINISTIC'),
      focus: z.null(),
      fallbackReason: intelligenceFallbackReasonSchema,
    }),
  ])
  .refine(
    (response) =>
      response.decisionId === response.facts.decisionId &&
      response.snapshotVersion === response.facts.snapshotVersion &&
      response.comparisonPlanId === (response.facts.comparison?.plan.planId ?? null),
    'Intelligence response identities must match supporting facts',
  );
export type IntelligenceResponse = z.infer<typeof intelligenceResponseSchema>;
export type IntelligenceFallbackReason = z.infer<typeof intelligenceFallbackReasonSchema>;

export const narrativeResponseVersion = 'decision-narrative-response-v2' as const;
export const narrativeRequestSchema = intelligenceRequestSchema.extend({
  mode: z.enum(['BASELINE', 'EXPLAIN']),
});
export const narrativeEmphasisSchema = z.enum([
  'FUNDING_OUTCOME',
  'OBLIGATION_SHORTFALL',
  'RECEIPT_EXPOSURE',
  'FUNDING_RESTRICTION',
  'MATERIAL_EVIDENCE',
  'RESERVE_TRADEOFF',
]);
const narrativeWorkFields = {
  ...intelligenceResponseFields,
  version: z.literal(narrativeResponseVersion),
  narrative: z.strictObject({
    emphasis: narrativeEmphasisSchema,
    headline: z.string().min(1),
    highlightedClaimId: intelligencePlanId,
    objectiveClaimId: intelligencePlanId,
    dependencyClaimId: intelligencePlanId.nullable(),
    dependencyEdgeIds: entityIds,
    comparisonClaimId: intelligencePlanId.nullable(),
    reviewClaimId: intelligencePlanId.nullable(),
  }),
};
export const narrativeResponseSchema = z
  .discriminatedUnion('origin', [
    z.strictObject({
      ...narrativeWorkFields,
      origin: z.enum(['MOCK', 'BEDROCK']),
      fallbackReason: z.null(),
      cache: z.literal('REUSED').optional(),
    }),
    z.strictObject({
      ...narrativeWorkFields,
      origin: z.literal('DETERMINISTIC'),
      fallbackReason: intelligenceFallbackReasonSchema.nullable(),
    }),
  ])
  .refine((r) => {
    if (
      r.decisionId !== r.facts.decisionId ||
      r.snapshotVersion !== r.facts.snapshotVersion ||
      r.comparisonPlanId !== (r.facts.comparison?.plan.planId ?? null)
    )
      return false;
    const claims = new Map(r.sections.map((c) => [c.id, c]));
    const n = r.narrative;
    const highlighted = claims.get(n.highlightedClaimId);
    const objective = claims.get(n.objectiveClaimId);
    const dependency = n.dependencyClaimId && claims.get(n.dependencyClaimId);
    const comparison = n.comparisonClaimId && claims.get(n.comparisonClaimId);
    const expectedKind = {
      FUNDING_OUTCOME: 'OBJECTIVE',
      OBLIGATION_SHORTFALL: 'NEW_GAP',
      RECEIPT_EXPOSURE: 'RECEIPT_EXPOSURE',
      FUNDING_RESTRICTION: 'RESTRICTION',
      MATERIAL_EVIDENCE: 'EVIDENCE',
      RESERVE_TRADEOFF: 'RESERVE_USE',
    }[n.emphasis];
    const review = n.reviewClaimId ? claims.get(n.reviewClaimId) : undefined;
    const linkedPlan =
      dependency && dependency.scope === 'COMPARISON' ? r.facts.comparison?.plan : r.facts.proposal;
    const activeEdges = linkedPlan?.valid
      ? linkedPlan.postTransferExposure?.dependencies
      : undefined;
    const warnings = r.sections.filter(
      (c) => c.mandatory && c.kind !== 'COMPARISON' && c.kind !== 'OBJECTIVE',
    );
    return (
      claims.size === r.sections.length &&
      highlighted &&
      (highlighted.kind === expectedKind ||
        (n.emphasis === 'FUNDING_RESTRICTION' && highlighted.kind === 'NO_ALTERNATIVE')) &&
      objective?.kind === 'OBJECTIVE' &&
      objective.scope === 'PROPOSAL' &&
      (n.comparisonClaimId === null
        ? r.comparisonPlanId === null
        : comparison &&
          comparison.kind === 'COMPARISON' &&
          comparison.planId === r.comparisonPlanId) &&
      (n.dependencyClaimId === null
        ? n.dependencyEdgeIds.length === 0
        : dependency &&
          dependency.kind === 'DEPENDENCIES' &&
          dependency.planId === highlighted.planId &&
          dependency.scope === highlighted.scope &&
          n.dependencyEdgeIds.length > 0 &&
          new Set(n.dependencyEdgeIds).size === n.dependencyEdgeIds.length &&
          n.dependencyEdgeIds.every((id) => activeEdges?.some((edge) => edge.id === id))) &&
      (n.reviewClaimId === null || review?.mandatory) &&
      (!r.facts.pendingEvidence.length || review?.kind === 'EVIDENCE') &&
      warnings.length === r.mandatoryWarnings.length &&
      new Set(r.mandatoryWarnings.map((w) => w.id)).size === warnings.length &&
      r.mandatoryWarnings.every((warning) =>
        warnings.some(
          (expected) =>
            expected.id === warning.id && JSON.stringify(expected) === JSON.stringify(warning),
        ),
      )
    );
  }, 'Narrative identities and claim roles must match the authorized response');
export type NarrativeResponse = z.infer<typeof narrativeResponseSchema>;
export type NarrativeEmphasis = z.infer<typeof narrativeEmphasisSchema>;

export const hostedLiveDeadlines = {
  sdk: 125_000,
  broker: 135_000,
  application: 150_000,
  proxy: 165_000,
  browser: 175_000,
} as const;
