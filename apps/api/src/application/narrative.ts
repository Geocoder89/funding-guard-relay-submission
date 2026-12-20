import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { NarrativeEmphasis, NarrativeResponse, SavedDecision } from '@funding-guard/contracts';
import { buildIntelligenceFacts } from './intelligence-facts.js';
import { buildClaims } from './intelligence-claims.js';

export const narrativeProtocol = 'decision-narrative-v2';
export const narrativePromptVersion = 'decision-emphasis-v1';
export const narrativeGrammarName = 'decision_narrative_v2';
export const narrativeInstruction = `Choose supported emphasis for this saved funding decision. Select an emphasis reference, its linked dependency choice, and one review reference. Copy only listed references. Return null only when the associated list is empty. Related dependencies describe recorded contingent exposure; other paths are separate. The server supplies the objective, comparison and all mandatory warnings. Never compute amounts, add prose, recommend actions or change eligibility.`;
const ref = z.string().regex(/^c[1-9][0-9]{0,2}$/);
const ordering = z.strictObject({
  version: z.literal(narrativeProtocol),
  emphasis: ref,
  dependency: ref.nullable(),
  review: ref.nullable(),
});
export const narrativeGrammar = JSON.stringify({
  type: 'object',
  additionalProperties: false,
  required: ['version', 'emphasis', 'dependency', 'review'],
  properties: {
    version: { type: 'string', enum: [narrativeProtocol] },
    emphasis: { type: 'string' },
    dependency: { anyOf: [{ type: 'string' }, { type: 'null' }] },
    review: { anyOf: [{ type: 'string' }, { type: 'null' }] },
  },
});
export type NarrativeOrdering = z.infer<typeof ordering>;
type Claim = ReturnType<typeof buildClaims>[number];
type Plan = ReturnType<typeof buildIntelligenceFacts>['proposal'];
type Edge = NonNullable<
  Extract<Plan, { valid: true }>['postTransferExposure']
>['dependencies'][number];
type Category = NarrativeEmphasis;

export function canonicalNarrativeJson(value: unknown): string {
  return JSON.stringify(value, (_key, entry: unknown) =>
    entry && typeof entry === 'object' && !Array.isArray(entry)
      ? Object.fromEntries(Object.entries(entry).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : entry,
  );
}
const headlines: Record<Category, string> = {
  FUNDING_OUTCOME: 'What this funding decision achieves',
  OBLIGATION_SHORTFALL: 'The proposal introduces an obligation shortfall',
  RECEIPT_EXPOSURE: 'The proposal puts expected receipts at risk',
  FUNDING_RESTRICTION: 'Recorded restrictions limit the funding options',
  MATERIAL_EVIDENCE: 'Material evidence needs review before selection',
  RESERVE_TRADEOFF: 'The alternative uses soft reserve buffer',
};

// Walk only the engine's active exposure edges. For receipts, keep edges on
// paths to a newly exposed receipt. For account impacts, start at that account's obligations.
function linkedEdges(edges: Edge[], sources: string[], receipts: string[] | null) {
  const reachable = new Set(sources);
  const targets = new Set(receipts ?? []);
  for (let pass = 0; pass < edges.length; pass++) {
    for (const edge of edges) {
      if (reachable.has(edge.fromNodeId)) reachable.add(edge.toNodeId);
      if (targets.has(edge.toNodeId)) targets.add(edge.fromNodeId);
    }
  }
  return edges.filter(
    (edge) =>
      reachable.has(edge.fromNodeId) &&
      (receipts ? targets.has(edge.toNodeId) : edge.toNodeType === 'MILESTONE'),
  );
}

export function prepareDecisionNarrative(decision: SavedDecision, comparisonPlanId?: string) {
  // Strip JSONB insertion order from claim identity while preserving ordered engine arrays.
  const facts = structuredClone(buildIntelligenceFacts(decision, comparisonPlanId));
  const catalogue = buildClaims(facts, canonicalNarrativeJson, true);
  const objective = catalogue.find((c) => c.kind === 'OBJECTIVE' && c.scope === 'PROPOSAL')!;
  const comparison = catalogue.find(
    (c) => c.kind === 'COMPARISON' && c.planId === facts.comparison?.plan.planId,
  );
  const proposal = facts.proposal;
  const post = proposal.valid ? proposal.postTransfer : null;
  const exposure = proposal.valid ? proposal.postTransferExposure : null;
  const dependency = catalogue.find(
    (c) => c.kind === 'DEPENDENCIES' && c.scope === 'PROPOSAL' && c.planId === proposal.planId,
  );
  const donorConstraints =
    facts.alternatives?.donors
      .filter((d) => d.exclusionReasons.length)
      .map((d) => ({
        accountId: d.accountId,
        reasons: d.exclusionReasons,
        permittedCapacityCents: d.permittedCapacityCents,
      })) ?? [];
  const options: { claim: Claim; category: Category; edges: Edge[]; headline?: string }[] = [];
  for (const claim of catalogue) {
    if (claim.kind === 'EVIDENCE')
      options.push({ claim, category: 'MATERIAL_EVIDENCE', edges: [] });
    if (claim.kind === 'RESERVE_USE')
      options.push({ claim, category: 'RESERVE_TRADEOFF', edges: [] });
    if (
      claim.kind === 'NO_ALTERNATIVE' ||
      (claim.kind === 'RESTRICTION' && claim.factPaths.includes('alternatives.donors')) ||
      (claim.kind === 'RESTRICTION' &&
        claim.factPaths.includes('proposal') &&
        (!proposal.valid || proposal.movement === 'PROHIBITED'))
    )
      options.push({ claim, category: 'FUNDING_RESTRICTION', edges: [] });
    if (claim.scope !== 'PROPOSAL' || !proposal.valid || !post) continue;
    if (claim.kind === 'NEW_GAP') {
      const index = Number(claim.factPaths[0]?.split('.').at(-1));
      const accountId = proposal.gapChanges[index]?.accountId;
      const before = proposal.baseline.accounts.find((a) => a.accountId === accountId);
      const after = post.accounts.find((a) => a.accountId === accountId);
      if (before && after && after.obligationShortfallCents > before.obligationShortfallCents) {
        const sources = after.includedObligationIds.filter((id) =>
          exposure?.potentiallyAffectedObligationIds.includes(id),
        );
        options.push({
          claim,
          category: 'OBLIGATION_SHORTFALL',
          headline:
            before.obligationShortfallCents === 0
              ? headlines.OBLIGATION_SHORTFALL
              : 'The proposal worsens an existing obligation shortfall',
          edges: linkedEdges(exposure?.dependencies ?? [], sources, null),
        });
      }
    }
    if (
      claim.kind === 'RECEIPT_EXPOSURE' &&
      proposal.exposureChanges?.newlyExposed.receiptIds.length &&
      exposure
    ) {
      options.push({
        claim,
        category: 'RECEIPT_EXPOSURE',
        edges: linkedEdges(
          exposure.dependencies,
          exposure.potentiallyAffectedObligationIds,
          proposal.exposureChanges.newlyExposed.receiptIds,
        ),
      });
    }
  }
  if (!options.length) options.push({ claim: objective, category: 'FUNDING_OUTCOME', edges: [] });
  let review = catalogue.filter(
    (c) =>
      c.mandatory && ['EVIDENCE', 'RESTRICTION', 'RESERVE_USE', 'NO_ALTERNATIVE'].includes(c.kind),
  );
  if (review.some((c) => c.kind === 'EVIDENCE'))
    review = review.filter((c) => c.kind === 'EVIDENCE');
  const candidates = catalogue.filter(
    (c) =>
      options.some((o) => o.claim === c) ||
      review.includes(c) ||
      c === dependency ||
      c === objective ||
      c === comparison,
  );
  const refs: Readonly<Record<string, string>> = Object.fromEntries(
    candidates.map((claim, i) => [claim.id, 'c' + (i + 1)]),
  );
  const lookup = (claim: Claim) => refs[claim.id]!;
  const eligible = options.map((o) => ({
    ...o,
    ref: lookup(o.claim),
    dependency: o.edges.length && dependency ? lookup(dependency) : null,
  }));
  const input = {
    version: narrativeProtocol,
    objective: { ref: lookup(objective), meaning: objective.text },
    comparison: comparison ? { ref: lookup(comparison), meaning: comparison.text } : null,
    emphasis: eligible.map(({ ref, category, claim, edges, dependency }) => ({
      ref,
      category,
      scope: claim.scope,
      meaning: claim.text,
      dependency,
      edges: edges.map((e) => [e.fromNodeType, e.fromNodeId, e.toNodeType, e.toNodeId]),
    })),
    review: review.map((c) => ({ ref: lookup(c), scope: c.scope, kind: c.kind, meaning: c.text })),
    donorConstraints,
    pendingEvidence: facts.pendingEvidence.map((e) => ({ obligationId: e.obligationId })),
  };
  const mapping = Object.entries(refs).map(([id, ref]) => [ref, id]);
  const digest = createHash('sha256')
    .update(canonicalNarrativeJson({ input, mapping }))
    .digest('hex');
  // All invocation-owned authority is detached from persistence and frozen before dispatch.
  const prepared = {
    facts,
    catalogue,
    objective,
    comparison,
    dependency,
    eligible,
    review,
    input,
    refs,
    digest,
    tooLarge:
      candidates.length > 128 || Buffer.byteLength(canonicalNarrativeJson(input)) > 12 * 1024,
  };
  return freezeNarrative(prepared);
}
function freezeNarrative<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const field of Object.values(value)) freezeNarrative(field);
    Object.freeze(value);
  }
  return value;
}
export type PreparedNarrative = ReturnType<typeof prepareDecisionNarrative>;
export type NarrativeInput = PreparedNarrative['input'];

export function baselineOrdering(p: PreparedNarrative): NarrativeOrdering {
  const ranks: Category[] = [
    'MATERIAL_EVIDENCE',
    'OBLIGATION_SHORTFALL',
    'RECEIPT_EXPOSURE',
    'FUNDING_RESTRICTION',
    'RESERVE_TRADEOFF',
    'FUNDING_OUTCOME',
  ];
  const emphasis = [...p.eligible].sort(
    (a, b) => ranks.indexOf(a.category) - ranks.indexOf(b.category),
  )[0]!;
  const first = p.review.find((c) => c.factPaths.includes('alternatives.donors')) ?? p.review[0];
  return {
    version: narrativeProtocol,
    emphasis: emphasis.ref,
    dependency: emphasis.dependency,
    review: first ? p.refs[first.id]! : null,
  };
}

export function validateNarrativeOrdering(raw: string, p: PreparedNarrative) {
  if (typeof raw !== 'string' || Buffer.byteLength(raw) > 4096) return 'OUTPUT_LIMIT' as const;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return 'INVALID_JSON' as const;
  }
  const decoded = ordering.safeParse(value);
  if (!decoded.success) return 'INVALID_NARRATIVE_STRUCTURE' as const;
  const order = decoded.data;
  const refs = [order.emphasis, order.dependency, order.review].filter(
    (x): x is string => x !== null,
  );
  if (refs.some((ref) => !Object.values(p.refs).includes(ref))) return 'UNKNOWN_CLAIM' as const;
  if (new Set(refs).size !== refs.length && order.emphasis !== order.review)
    return 'DUPLICATE_CLAIM' as const;
  const selected = p.eligible.find((e) => e.ref === order.emphasis);
  if (!selected || order.dependency !== selected.dependency) return 'UNSUPPORTED_SCOPE' as const;
  if (p.review.length && order.review === null) return 'MISSING_COVERAGE' as const;
  if (order.review && !p.review.some((c) => p.refs[c.id] === order.review))
    return 'UNSUPPORTED_SCOPE' as const;
  return order;
}

export function renderDecisionNarrative(
  p: PreparedNarrative,
  order: NarrativeOrdering,
  origin: NarrativeResponse['origin'],
  fallbackReason: NarrativeResponse['fallbackReason'],
) {
  const selected = p.eligible.find((e) => e.ref === order.emphasis)!;
  const review = p.review.find((c) => p.refs[c.id] === order.review);
  // The provider only chooses IDs. Rendering always retains the full catalogue and warnings.
  return {
    decisionId: p.facts.decisionId,
    snapshotVersion: p.facts.snapshotVersion,
    comparisonPlanId: p.facts.comparison?.plan.planId ?? null,
    origin,
    fallbackReason,
    facts: p.facts,
    sections: p.catalogue,
    mandatoryWarnings: p.catalogue.filter(
      (c) => c.mandatory && c.kind !== 'COMPARISON' && c.kind !== 'OBJECTIVE',
    ),
    narrative: {
      emphasis: selected.category,
      headline: selected.headline ?? headlines[selected.category],
      highlightedClaimId: selected.claim.id,
      objectiveClaimId: p.objective.id,
      dependencyClaimId: order.dependency ? (p.dependency?.id ?? null) : null,
      dependencyEdgeIds: selected.edges.map((e) => e.id),
      comparisonClaimId: p.comparison?.id ?? null,
      reviewClaimId: review?.id ?? null,
    },
    limitations: [
      'Expected receipts are contingent and excluded from settled cash.',
      'Account gaps do not allocate unpaid amounts to individual obligations.',
      'Intelligence neither selects a plan nor changes financial state.',
    ],
  };
}
