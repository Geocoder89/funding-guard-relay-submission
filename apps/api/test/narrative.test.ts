import { expect, test, vi } from 'vitest';
import { narrativeResponseSchema } from '@funding-guard/contracts';
import {
  prepareDecisionNarrative,
  baselineOrdering,
  canonicalNarrativeJson,
  validateNarrativeOrdering,
} from '../src/application/narrative.js';
import {
  createNarrativeRuntime,
  mockNarrativeProvider,
} from '../src/application/narrative-runtime.js';
import type { NarrativeProvider } from '../src/application/narrative-runtime.js';
import {
  injectedNarrativeBedrockProvider,
  narrativeConverseCommand,
} from '../src/application/narrative-bedrock.js';
import { intelligenceRequestBytes } from '../src/application/intelligence-bedrock.js';
import { revised, portfolio } from '../../../packages/domain/test/planner.helpers.js';
import {
  deferred,
  intelligenceCaseIds,
  intelligenceDecision,
  syntheticIntelligenceCase,
} from './intelligence.corpus.js';

const kitchen = syntheticIntelligenceCase('revised-kitchen');
function run(
  decision = kitchen,
  provider?: NarrativeProvider,
  mode = 'EXPLAIN',
  runtime = createNarrativeRuntime(),
  business = 'demo',
) {
  return runtime(
    business,
    decision.id,
    { expectedSnapshotVersion: decision.snapshotVersion, mode },
    async () => decision,
    provider,
  );
}
test.each(intelligenceCaseIds)(
  '%s grounds a deterministic baseline and an accepted mock within the complete envelope limit',
  async (name) => {
    const d = syntheticIntelligenceCase(name);
    const prepared = prepareDecisionNarrative(d);
    const envelope = narrativeConverseCommand(canonicalNarrativeJson(prepared.input)).input;
    expect(Buffer.byteLength(JSON.stringify(envelope))).toBeLessThanOrEqual(
      intelligenceRequestBytes,
    );
    expect(Object.isFrozen(prepared.refs)).toBe(true);
    for (const claim of prepared.catalogue)
      expect(JSON.stringify(prepared.input)).not.toContain(claim.id);
    const baseline = await run(d, undefined, 'BASELINE');
    const mocked = await run(d, mockNarrativeProvider);
    expect(narrativeResponseSchema.parse(baseline)).toEqual(baseline);
    expect(mocked).toMatchObject({
      origin: 'MOCK',
      facts: baseline.facts,
      mandatoryWarnings: baseline.mandatoryWarnings,
    });
    if (name === 'initial') {
      expect(prepared.input.emphasis.map((e) => e.category)).toEqual(['FUNDING_OUTCOME']);
      expect(mocked.narrative.headline).toBe(baseline.narrative.headline);
      expect(
        d.results.plans.some(
          (p) => p.roles.includes('ORIGINAL') && p.roles.includes('ALTERNATIVE'),
        ),
      ).toBe(true);
    } else expect(mocked.narrative.emphasis).toBe('RECEIPT_EXPOSURE');
    if (name === 'revised-kitchen') {
      expect(baseline.narrative.emphasis).toBe('OBLIGATION_SHORTFALL');
      expect(mocked.narrative.headline).not.toBe(baseline.narrative.headline);
      expect(mocked.narrative.dependencyEdgeIds).toHaveLength(2);
    }
    if (name === 'restricted') {
      expect(
        prepared.input.donorConstraints.some((d) =>
          d.reasons.includes('TRANSFER_PERMISSION_MISSING'),
        ),
      ).toBe(true);
      expect(baseline.facts.comparison?.residualTargetGapCents).toBeGreaterThan(0);
    }
    if (name === 'pending-evidence') {
      expect(baseline.narrative.emphasis).toBe('MATERIAL_EVIDENCE');
      expect(prepared.input.review.map((c) => c.kind)).toEqual(['EVIDENCE']);
      expect(mocked.narrative.reviewClaimId).toBe(baseline.narrative.reviewClaimId);
    }
  },
);
test.each(['unknown', 'wrong-plan', 'unrelated-dependency', 'missing-review', 'oversize'] as const)(
  'atomically falls back for %s',
  async (kind) => {
    const p = prepareDecisionNarrative(kitchen);
    const base = baselineOrdering(p);
    const comparisonRef = p.refs[p.comparison!.id]!;
    const receiptRef = p.eligible.find((e) => e.category === 'RECEIPT_EXPOSURE')!.ref;
    const raw =
      kind === 'oversize'
        ? ' '.repeat(4097)
        : JSON.stringify({
            ...base,
            ...(kind === 'unknown'
              ? { emphasis: 'c999' }
              : kind === 'wrong-plan'
                ? { emphasis: comparisonRef }
                : kind === 'unrelated-dependency'
                  ? { dependency: receiptRef }
                  : { review: null }),
          });
    const result = await run(kitchen, {
      origin: 'MOCK',
      identity: 'invalid',
      async order() {
        return raw;
      },
    });
    expect(result).toMatchObject({ origin: 'DETERMINISTIC', fallbackReason: 'INVALID_OUTPUT' });
    expect(result.narrative).toEqual((await run(kitchen, undefined, 'BASELINE')).narrative);
  },
);
test('milestone-only impact is bounded to the affected account, excluding alternative-only edges', async () => {
  const s = revised();
  s.dependencies = s.dependencies.filter((e) => e.toNodeType !== 'RECEIPT');
  s.expectedReceipts = [];
  s.milestones.push({ ...s.milestones[0]!, id: 'office-milestone', projectId: 'project-c' });
  s.dependencies.push({
    ...s.dependencies[0]!,
    fromNodeType: 'OBLIGATION',
    toNodeType: 'MILESTONE',
    id: 'office-edge',
    fromNodeId: 'bill-c',
    toNodeId: 'office-milestone',
  });
  const d = intelligenceDecision(s, 'multi-account', {
    transfers: [
      { sourceAccountId: 'A', destinationAccountId: 'B', amountCents: 400000 },
      { sourceAccountId: 'C', destinationAccountId: 'B', amountCents: 300000 },
    ],
    alternativeDestinationAccountId: 'B',
  });
  const p = prepareDecisionNarrative(d);
  const impacts = p.eligible.filter((e) => e.category === 'OBLIGATION_SHORTFALL');
  expect(impacts).toHaveLength(2);
  expect(impacts.map((e) => e.edges.map((edge) => edge.fromNodeId))).toEqual([
    ['bill-a'],
    ['bill-c'],
  ]);
  expect(p.eligible.some((e) => e.category === 'RECEIPT_EXPOSURE')).toBe(false);
  expect(p.catalogue.some((c) => c.kind === 'DEPENDENCIES' && c.scope === 'COMPARISON')).toBe(
    false,
  );
});
test('alternative-specific exposure remains inspectable but cannot explain proposal emphasis', () => {
  const d = intelligenceDecision(revised(), 'other-exposure');
  const alternatives = d.results.alternatives;
  const original = d.results.original;
  if (!alternatives?.valid || !original.valid || !original.postTransferExposure)
    throw Error('fixture');
  // Inject an independent affected path into the stored comparison to challenge attribution,
  // without asking the test to recalculate the engine.
  const selected = alternatives.candidates[0]!;
  Object.assign(selected.evaluation, {
    postTransferExposure: {
      ...original.postTransferExposure,
      dependencies: original.postTransferExposure.dependencies.map((e) => ({
        ...e,
        id: 'comparison-' + e.id,
      })),
    },
  });
  const p = prepareDecisionNarrative(d);
  const base = baselineOrdering(p);
  expect(p.catalogue.some((c) => c.kind === 'DEPENDENCIES' && c.scope === 'COMPARISON')).toBe(true);
  expect(p.eligible.flatMap((e) => e.edges).every((e) => !e.id.startsWith('comparison-'))).toBe(
    true,
  );
  expect(validateNarrativeOrdering(JSON.stringify(base), p)).toEqual(base);
});
test('reserve trade-off is scoped to the existing plan, with no trade-off for unavailable alternatives', () => {
  const s = portfolio([
    { balance: 0, bill: 80 },
    { balance: 100, bill: 0, soft: 50 },
  ]);
  const d = intelligenceDecision(s, 'reserves', {
    transfers: [],
    alternativeDestinationAccountId: 'account-0',
  });
  const p = prepareDecisionNarrative(d);
  expect(p.eligible.find((e) => e.category === 'RESERVE_TRADEOFF')?.claim.planId).toBe(
    p.facts.comparison?.plan.planId,
  );
  s.policy.transferPermissions = [];
  const unavailable = prepareDecisionNarrative(
    intelligenceDecision(s, 'no-plan', {
      transfers: [],
      alternativeDestinationAccountId: 'account-0',
    }),
  );
  expect(unavailable.comparison).toBeUndefined();
  expect(unavailable.eligible.some((e) => e.claim.kind === 'NO_ALTERNATIVE')).toBe(true);
});
test('canonical mapping coalesces equivalent representations, stays isolated by business, and resists provider mutation', async () => {
  const reordered = structuredClone(kitchen);
  if (!reordered.results.original.valid) throw Error('fixture');
  for (const change of reordered.results.original.gapChanges) {
    const entries = Object.entries(change).reverse();
    for (const key of Object.keys(change)) Reflect.deleteProperty(change, key);
    Object.assign(change, Object.fromEntries(entries));
  }
  expect(prepareDecisionNarrative(kitchen).digest).toBe(prepareDecisionNarrative(reordered).digest);
  const order = vi.fn<NarrativeProvider['order']>(async (input, s) => {
    const raw = await mockNarrativeProvider.order(input, s);
    input.emphasis.splice(0);
    input.review.splice(0);
    return raw;
  });
  const provider = { ...mockNarrativeProvider, order };
  const runtime = createNarrativeRuntime();
  const original = await run(kitchen, provider, 'EXPLAIN', runtime);
  const second = await run(reordered, provider, 'EXPLAIN', runtime);
  expect(second.narrative).toEqual(original.narrative);
  expect(order).toHaveBeenCalledTimes(1);
  await run(kitchen, provider, 'EXPLAIN', runtime, 'other');
  expect(order).toHaveBeenCalledTimes(2);
});
test('baseline dispatches no provider, and a late response cannot replace fallback or enter the cache', async () => {
  const held = deferred<string>();
  const order = vi.fn<NarrativeProvider['order']>(async () => held.promise);
  const provider = { ...mockNarrativeProvider, order };
  const runtime = createNarrativeRuntime(Date.now, 10);
  const baseline = await run(kitchen, provider, 'BASELINE', runtime);
  expect(order).not.toHaveBeenCalled();
  const fallback = await run(kitchen, provider, 'EXPLAIN', runtime);
  expect(fallback).toMatchObject({
    origin: 'DETERMINISTIC',
    fallbackReason: 'PROVIDER_TIMEOUT',
    narrative: baseline.narrative,
  });
  expect(order.mock.calls[0]![1].aborted).toBe(true);
  held.resolve(
    await mockNarrativeProvider.order(order.mock.calls[0]![0], new AbortController().signal),
  );
  await vi.waitFor(async () => {
    order.mockImplementation(mockNarrativeProvider.order);
    expect((await run(kitchen, provider, 'EXPLAIN', runtime)).origin).toBe('MOCK');
  });
  expect(order).toHaveBeenCalledTimes(2);
});
test('V2 Bedrock construction shares existing transport bounds through an injected reserve and reply', async () => {
  const finish = vi.fn();
  const reserve = vi.fn(() => finish);
  const send = vi.fn<Parameters<typeof injectedNarrativeBedrockProvider>[0]>(
    async (command, signal) => {
      const input = JSON.parse(command.input.messages![0]!.content![0]!.text!);
      const text = await mockNarrativeProvider.order(input, signal);
      return {
        $metadata: {},
        metrics: { latencyMs: 5 },
        stopReason: 'end_turn',
        output: { message: { role: 'assistant', content: [{ text }] } },
        usage: { inputTokens: 1800, outputTokens: 50, totalTokens: 1850 },
      };
    },
  );
  const adapter = injectedNarrativeBedrockProvider(send, reserve);
  expect(await run(kitchen, adapter)).toMatchObject({ origin: 'BEDROCK' });
  expect(send).toHaveBeenCalledTimes(1);
  expect(send.mock.calls[0]![0].input.outputConfig?.textFormat?.structure?.jsonSchema?.name).toBe(
    'decision_narrative_v2',
  );
  expect(finish).toHaveBeenCalledWith(false);
  const input = prepareDecisionNarrative(kitchen).input;
  await expect(
    adapter.order(
      { ...input, objective: { ...input.objective, meaning: 'x'.repeat(12288) } },
      new AbortController().signal,
    ),
  ).rejects.toMatchObject({ reason: 'INPUT_LIMIT' });
  expect(reserve).toHaveBeenCalledTimes(1);
});

test('V1 and V2 share the same occupied execution slot in the service', async () => {
  const { createIntelligenceWork } = await import('../src/application/intelligence-work.js');
  const { createIntelligenceRuntime, mockIntelligenceProvider } =
    await import('../src/application/intelligence.js');
  const work = createIntelligenceWork();
  const v1 = createIntelligenceRuntime(Date.now, 25_000, work);
  const v2 = createNarrativeRuntime(Date.now, 25_000, work);
  const hold = deferred<void>();
  const entered = deferred<void>();
  const loaded = v1(
    'demo',
    kitchen.id,
    { expectedSnapshotVersion: kitchen.snapshotVersion },
    async () => kitchen,
    {
      ...mockIntelligenceProvider,
      async order(input, signal) {
        entered.resolve();
        await hold.promise;
        return mockIntelligenceProvider.order(input, signal);
      },
    },
  );
  await entered.promise;
  const baseline = await run(kitchen, mockNarrativeProvider, 'BASELINE', v2);
  expect(baseline.fallbackReason).toBeNull();
  expect(await run(kitchen, mockNarrativeProvider, 'EXPLAIN', v2)).toMatchObject({
    fallbackReason: 'PROVIDER_BUSY',
  });
  hold.resolve();
  expect((await loaded).origin).toBe('MOCK');
  expect((await run(kitchen, mockNarrativeProvider, 'EXPLAIN', v2)).origin).toBe('MOCK');
});
