import { expect, test, vi } from 'vitest';
import { createIntelligenceRuntime } from '../src/application/intelligence.js';
import { intelligenceConverseCommand } from '../src/application/intelligence-bedrock.js';
import { prepareIntelligenceOrdering } from '../src/application/intelligence.js';
import type { OrderingRejectionEvent } from '../src/application/intelligence.js';
import {
  deterministicNarrative,
  narrativeGrammar,
  narrativeInstruction,
  prepareNarrative,
  validateNarrative,
} from '../scripts/intelligence-v2/prototype.js';
import { intelligenceCaseIds, syntheticIntelligenceCase } from './intelligence.corpus.js';

const kitchen = syntheticIntelligenceCase('revised-kitchen');
type Proto = NonNullable<ReturnType<typeof prepareNarrative>>;
const version = kitchen.snapshotVersion;
const wire = (value: unknown) => JSON.stringify(value);

test.each([
  ['INVALID_JSON', '{'],
  ['INVALID_SCHEMA', '{}'],
  ['UNKNOWN_CLAIM', 'unknown'],
  ['DUPLICATE_CLAIM', 'duplicate'],
  ['UNSUPPORTED_SCOPE', 'scope'],
  ['MISSING_COVERAGE', 'coverage'],
  ['OUTPUT_LIMIT', 'large'],
] as const)(
  'V1 bounded %s diagnostic preserves atomic fallback and avoids cache success',
  async (reason, fixture) => {
    const runtime = createIntelligenceRuntime();
    const observe = vi.fn<(event: OrderingRejectionEvent) => void>();
    const order = vi.fn(async (input: ReturnType<typeof prepareIntelligenceOrdering>['input']) => {
      const objective = input.claims.find((c) => c.kind === 'OBJECTIVE')!.id;
      const compare = input.claims.find((c) => c.kind === 'COMPARISON')!.id;
      const risk = input.claims.find((c) => c.kind === 'NEW_GAP')!.id;
      const output = (claimIds: string[]) =>
        wire({ version: input.version, focus: 'PROPOSAL', claimIds });
      if (fixture === 'unknown') return output(['private-marker']);
      if (fixture === 'duplicate') return output([objective, objective]);
      if (fixture === 'scope') return output([objective, compare]);
      if (fixture === 'coverage') return output([risk]);
      if (fixture === 'large') return 'x'.repeat(4097);
      return fixture;
    });
    const run = () =>
      runtime(
        'demo',
        kitchen.id,
        { expectedSnapshotVersion: version },
        async () => kitchen,
        { origin: 'BEDROCK', identity: 'offline-rejected', order },
        observe,
      );
    for (let attempt = 0; attempt < 2; attempt++) {
      const result = await run();
      expect(result).toMatchObject({ origin: 'DETERMINISTIC', fallbackReason: 'INVALID_OUTPUT' });
      expect(result.sections).toEqual(prepareIntelligenceOrdering(kitchen).catalogue);
    }
    expect(order).toHaveBeenCalledTimes(2);
    expect(observe.mock.calls).toEqual([
      [{ protocol: 'decision-intelligence-v1', origin: 'BEDROCK', reason }],
      [{ protocol: 'decision-intelligence-v1', origin: 'BEDROCK', reason }],
    ]);
  },
);

test.each(intelligenceCaseIds)(
  'compact %s uses short local references, grounded coverage and all mandatory claims',
  (id) => {
    const decision = syntheticIntelligenceCase(id);
    const p = prepareNarrative(decision)!;
    const v1 = intelligenceConverseCommand(wire(prepareIntelligenceOrdering(decision).input)).input;
    const envelope = {
      ...v1,
      system: [{ text: narrativeInstruction }],
      messages: [{ role: 'user', content: [{ text: wire(p.input) }] }],
      outputConfig: {
        textFormat: {
          type: 'json_schema',
          structure: {
            jsonSchema: { name: 'decision_narrative_v2_prototype', schema: narrativeGrammar },
          },
        },
      },
    };
    expect(Buffer.byteLength(wire(envelope))).toBeLessThan(Buffer.byteLength(wire(v1)));
    expect(p.input.claims.every((c) => /^c\d{1,3}$/.test(c.ref))).toBe(true);
    for (const ref of p.references) expect(wire(p.input)).not.toContain(ref.claim.id);
    const result = validateNarrative(wire(deterministicNarrative(p)), p, decision.snapshotVersion);
    if (!result.ok) throw Error('expected grounded narrative');
    expect(result.sections.find((s) => s.role === 'lead')?.claim.kind).toBe('OBJECTIVE');
    expect(result.sections.find((s) => s.role === 'tradeoff')?.claim.planId).toBe(
      p.facts.comparison?.plan.planId,
    );
    expect(
      new Set(
        [...result.mandatory, ...result.sections.map((s) => s.claim)]
          .filter((c) => c.mandatory)
          .map((c) => c.id),
      ),
    ).toEqual(new Set(p.catalogue.filter((c) => c.mandatory).map((c) => c.id)));
    const review = result.sections.find((s) => s.role === 'review')?.claim;
    if (id === 'pending-evidence') expect(review?.kind).toBe('EVIDENCE');
    if (id === 'restricted') {
      expect(review?.factPaths).toContain('alternatives.donors');
      expect(p.facts.comparison?.residualTargetGapCents).toBeGreaterThan(0);
    }
  },
);

test('same grounded narrative permits a receipt-first consequence and retains the gap warning', () => {
  const p = prepareNarrative(kitchen)!;
  const baseline = deterministicNarrative(p);
  const receipts = p.references.find(
    (r) => r.claim.kind === 'RECEIPT_EXPOSURE' && r.claim.scope === 'PROPOSAL',
  )!;
  const result = validateNarrative(wire({ ...baseline, impact: receipts.ref }), p, version);
  if (!result.ok) throw Error('expected receipt emphasis');
  expect(result.sections.find((s) => s.role === 'impact')?.claim.id).toBe(receipts.claim.id);
  expect(result.mandatory).toContainEqual(
    expect.objectContaining({ kind: 'NEW_GAP', scope: 'PROPOSAL' }),
  );
  expect(baseline.impact).not.toBe(receipts.ref);
});

test.each([
  ['unknown', 'UNKNOWN_CLAIM'],
  ['cross-plan', 'UNSUPPORTED_SCOPE'],
  ['missing-warning-slot', 'MISSING_COVERAGE'],
  ['missing-objective', 'INVALID_NARRATIVE_STRUCTURE'],
  ['duplicate', 'DUPLICATE_CLAIM'],
  ['stale', 'STALE_SNAPSHOT'],
] as const)('V2 atomically rejects %s', (variant, reason) => {
  const p: Proto = prepareNarrative(kitchen)!;
  const base = deterministicNarrative(p);
  const output =
    variant === 'unknown'
      ? { ...base, impact: 'c999' }
      : variant === 'cross-plan'
        ? { ...base, impact: base.tradeoff }
        : variant === 'missing-warning-slot'
          ? { ...base, review: null }
          : variant === 'missing-objective'
            ? { ...base, lead: null }
            : variant === 'duplicate'
              ? { ...base, review: base.lead }
              : base;
  expect(validateNarrative(wire(output), p, version + (variant === 'stale' ? 1 : 0))).toEqual({
    ok: false,
    reason,
  });
});

test('V1 hashes depend on nested object order even for the same decision, while the compact request is stable', () => {
  const reordered = structuredClone(kitchen);
  const result = reordered.results.original;
  if (!result.valid) throw Error('expected valid fixture');
  for (const entry of result.gapChanges) {
    const fields = Object.entries(entry).reverse();
    for (const key of Object.keys(entry)) Reflect.deleteProperty(entry, key);
    Object.assign(entry, Object.fromEntries(fields));
  }
  const original = prepareIntelligenceOrdering(kitchen);
  const rehydrated = prepareIntelligenceOrdering(reordered);
  expect(rehydrated.facts).toEqual(original.facts);
  expect(rehydrated.catalogue.map((c) => c.id)).not.toEqual(original.catalogue.map((c) => c.id));
  expect(prepareNarrative(reordered)?.input).toEqual(prepareNarrative(kitchen)?.input);
});
