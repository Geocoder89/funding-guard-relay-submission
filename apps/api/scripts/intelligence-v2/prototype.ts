// Offline architecture prototype only. No transport, provider or persistent state.
import { z } from 'zod';
import type { SavedDecision } from '@funding-guard/contracts';
import { prepareIntelligenceOrdering } from '../../src/application/intelligence.js';

const version = 'decision-narrative-v2-prototype';
const roles = ['lead', 'impact', 'dependency', 'tradeoff', 'review'] as const;
type Role = (typeof roles)[number];
type Catalogue = ReturnType<typeof prepareIntelligenceOrdering>['catalogue'];
type Claim = Catalogue[number];
const scope = (c: Claim) => c.scope;
const schema = z.strictObject({
  version: z.literal(version),
  lead: z.string(),
  impact: z.string().nullable(),
  dependency: z.string().nullable(),
  tradeoff: z.string().nullable(),
  review: z.string().nullable(),
});
export const narrativeInstruction = `Arrange a grounded explanation of a saved funding decision. Fill the lead, impact, dependency, tradeoff and review slots using their supplied eligible references. Use null only if a slot has no eligible choices. Use the most material impact and review cue. Never add facts, calculations, prose, transfers, recommendations or actions. Mandatory warnings are added by the application.`;
export const narrativeGrammar = JSON.stringify({
  type: 'object',
  additionalProperties: false,
  required: ['version', ...roles],
  properties: {
    version: { type: 'string', enum: [version] },
    lead: { type: 'string' },
    ...Object.fromEntries(
      roles.slice(1).map((role) => [role, { anyOf: [{ type: 'string' }, { type: 'null' }] }]),
    ),
  },
});

export function prepareNarrative(decision: SavedDecision, comparisonPlanId?: string) {
  const { facts, catalogue } = prepareIntelligenceOrdering(decision, comparisonPlanId);
  const boundComparison = (c: Claim) =>
    c.planId !== null && c.planId === facts.comparison?.plan.planId;
  const eligible: Record<Role, Claim[]> = {
    lead: catalogue.filter((c) => c.kind === 'OBJECTIVE' && c.scope === 'PROPOSAL'),
    impact: catalogue.filter(
      (c) =>
        c.scope === 'PROPOSAL' &&
        (c.kind === 'NEW_GAP' ||
          c.kind === 'RESIDUAL_GAP' ||
          (c.kind === 'RECEIPT_EXPOSURE' && c.mandatory)),
    ),
    dependency: catalogue.filter(
      (c) => c.kind === 'DEPENDENCIES' && (c.scope === 'PROPOSAL' || boundComparison(c)),
    ),
    tradeoff: catalogue.filter((c) => c.kind === 'COMPARISON' && boundComparison(c)),
    review: catalogue.filter(
      (c) =>
        c.mandatory &&
        ['EVIDENCE', 'RESTRICTION', 'NO_ALTERNATIVE', 'RESERVE_USE'].includes(c.kind),
    ),
  };
  const choices = catalogue.filter((c) => roles.some((role) => eligible[role].includes(c)));
  if (choices.length > 128) return null;
  const references = choices.map((claim, i) => ({ ref: 'c' + (i + 1), claim }));
  const input = {
    version,
    claims: references.map(({ ref, claim }) => ({
      ref,
      scope: scope(claim),
      kind: claim.kind,
      meaning: claim.text,
    })),
    slots: Object.fromEntries(
      roles.map((role) => [
        role,
        references.filter(({ claim }) => eligible[role].includes(claim)).map(({ ref }) => ref),
      ]),
    ),
  };
  if (Buffer.byteLength(JSON.stringify(input), 'utf8') > 12 * 1024) return null;
  return { input, references, catalogue, facts };
}
type Prepared = NonNullable<ReturnType<typeof prepareNarrative>>;

export function deterministicNarrative(p: Prepared) {
  // Prefer actionable review context and a material incremental consequence before residuals.
  const priorities: Partial<Record<Role, (claim: Claim) => number>> = {
    impact: (c) => (c.kind === 'NEW_GAP' ? 3 : c.kind === 'RECEIPT_EXPOSURE' ? 2 : 1),
    review: (c) =>
      c.kind === 'EVIDENCE'
        ? 5
        : c.factPaths.includes('alternatives.donors')
          ? 4
          : c.kind === 'NO_ALTERNATIVE'
            ? 3
            : c.kind === 'RESERVE_USE'
              ? 2
              : 1,
  };
  const best = (role: Role) => {
    const rank = priorities[role] ?? (() => 0);
    return (
      p.references
        .filter(({ ref }) => p.input.slots[role]!.includes(ref))
        .sort((a, b) => rank(b.claim) - rank(a.claim))[0]?.ref ?? null
    );
  };
  return {
    version,
    lead: best('lead')!,
    impact: best('impact'),
    dependency: best('dependency'),
    tradeoff: best('tradeoff'),
    review: best('review'),
  };
}

export function validateNarrative(raw: string, p: Prepared, currentSnapshotVersion: number) {
  if (currentSnapshotVersion !== p.facts.snapshotVersion)
    return { ok: false as const, reason: 'STALE_SNAPSHOT' };
  if (Buffer.byteLength(raw, 'utf8') > 4096) return { ok: false as const, reason: 'OUTPUT_LIMIT' };
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return { ok: false as const, reason: 'INVALID_JSON' };
  }
  const result = schema.safeParse(json);
  if (!result.success) return { ok: false as const, reason: 'INVALID_NARRATIVE_STRUCTURE' };
  const used = new Set<string>();
  const sections: { role: Role; claim: Claim }[] = [];
  for (const role of roles) {
    const ref = result.data[role];
    if (ref === null) {
      if (p.input.slots[role]!.length) return { ok: false as const, reason: 'MISSING_COVERAGE' };
      continue;
    }
    const match = p.references.find((x) => x.ref === ref);
    if (!match) return { ok: false as const, reason: 'UNKNOWN_CLAIM' };
    if (used.has(ref)) return { ok: false as const, reason: 'DUPLICATE_CLAIM' };
    if (!p.input.slots[role]!.includes(ref))
      return { ok: false as const, reason: 'UNSUPPORTED_SCOPE' };
    sections.push({ role, claim: match.claim });
    used.add(ref);
  }
  return {
    ok: true as const,
    sections,
    mandatory: p.catalogue.filter((c) => c.mandatory && !sections.some((s) => s.claim.id === c.id)),
  };
}
