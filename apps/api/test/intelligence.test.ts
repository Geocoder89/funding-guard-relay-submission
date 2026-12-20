import { expect, test, vi } from 'vitest';
import {
  intelligenceResponseSchema,
  intelligenceResponseVersion,
  intelligenceVersion,
} from '@funding-guard/contracts';
import { revised, restricted, portfolio } from '../../../packages/domain/test/planner.helpers.js';
import { buildIntelligenceFacts } from '../src/application/intelligence-facts.js';
import { buildClaims } from '../src/application/intelligence-claims.js';
import { planId } from '../src/application/decisions.js';

import {
  createIntelligenceRuntime,
  mockIntelligenceProvider,
} from '../src/application/intelligence.js';
import type { IntelligenceProvider } from '../src/application/intelligence.js';
import { deferred, intelligenceDecision } from './intelligence.corpus.js';

const request = { expectedSnapshotVersion: 2 };
const saved = () => intelligenceDecision(revised());
const run = (
  runtime = createIntelligenceRuntime(),
  provider?: IntelligenceProvider,
  d = saved(),
  business = 'business-a',
  input: unknown = { expectedSnapshotVersion: d.snapshotVersion },
) => runtime(business, d.id, input, async () => d, provider);
const ordering = (ids: string[], focus = 'PROPOSAL') =>
  JSON.stringify({ version: intelligenceVersion, focus, claimIds: ids });

test('revised Kitchen reports $2,000 shortfall and $15,000 newly exposed while the split alternative avoids both', () => {
  const d = saved();
  const f = buildIntelligenceFacts({
    ...d,
    results: { ...d.results, plans: [...d.results.plans].reverse() },
  });
  expect(f.proposal).toMatchObject({
    gapChanges: expect.arrayContaining([
      { accountId: 'A', beforeCents: 0, afterCents: 200000, change: 'NEW' },
    ]),
    postTransfer: { totalObligationShortfallCents: 200000 },
    exposureChanges: { newlyExposed: { totalAmountCents: 1500000 } },
    postTransferExposure: {
      dependencies: expect.arrayContaining([
        expect.objectContaining({ fromNodeType: 'OBLIGATION' }),
        expect.objectContaining({ toNodeType: 'RECEIPT' }),
      ]),
    },
  });
  expect(f.comparison).toMatchObject({
    fundedAmountCents: 400000,
    residualTargetGapCents: 0,
    plan: {
      transfers: [
        { sourceAccountId: 'A', destinationAccountId: 'B', amountCents: 200000 },
        { sourceAccountId: 'C', destinationAccountId: 'B', amountCents: 200000 },
      ],
      postTransfer: { totalFundingGapCents: 0 },
      exposureChanges: { newlyExposed: { totalAmountCents: 0 } },
    },
  });
  const exposed = f.proposal.valid && f.proposal.postTransferExposure;
  expect(exposed && exposed.receipts.receiptIds).toHaveLength(1);
  expect(
    buildClaims(f)
      .map((c) => c.text)
      .join(' '),
  ).toContain('USD 15,000.00');
});
test('converging active paths retain one exposed receipt', () => {
  const s = revised();
  const milestone = s.milestones[0]!;
  s.milestones = [...s.milestones, { ...milestone, id: 'parallel' }];
  s.dependencies = [
    ...s.dependencies,
    ...s.dependencies
      .filter((e) => e.toNodeId === milestone.id || e.fromNodeId === milestone.id)
      .map((e) => ({
        ...e,
        id: 'parallel-' + e.id,
        fromNodeId: e.fromNodeId === milestone.id ? 'parallel' : e.fromNodeId,
        toNodeId: e.toNodeId === milestone.id ? 'parallel' : e.toNodeId,
      })),
  ];
  const f = buildIntelligenceFacts(intelligenceDecision(s));
  expect(f.proposal).toMatchObject({
    postTransferExposure: {
      affectedMilestoneIds: expect.arrayContaining(['parallel']),
      receipts: {
        totalAmountCents: 1500000,
        receiptIds: expect.arrayContaining([expect.any(String)]),
      },
    },
  });
  if (!f.proposal.valid) throw new Error('Fixture invalid');
  expect(f.proposal.postTransferExposure?.receipts.receiptIds).toHaveLength(1);
});
test('partial plan preserves residual portfolio gap and excluded donor reasons', () => {
  const f = buildIntelligenceFacts(intelligenceDecision(restricted()));
  expect(f.alternatives).toMatchObject({
    coverage: 'PARTIAL_PLAN',
    donors: expect.arrayContaining([
      expect.objectContaining({
        accountId: 'C',
        exclusionReasons: expect.arrayContaining(['TRANSFER_PERMISSION_MISSING']),
      }),
    ]),
  });
  expect(f.comparison).toMatchObject({
    residualTargetGapCents: 400000,
    plan: { postTransfer: { totalFundingGapCents: 400000 } },
  });
  expect(buildClaims(f).find((c) => c.kind === 'COMPARISON')?.text).toContain(
    'leaves USD 4,000.00',
  );
});
test('no feasible plan and reserve use remain explicit', () => {
  const s = restricted();
  s.policy.transferPermissions = [];
  expect(buildClaims(buildIntelligenceFacts(intelligenceDecision(s))).map((c) => c.kind)).toContain(
    'NO_ALTERNATIVE',
  );
  const p = portfolio([
    { balance: 0, bill: 80 },
    { balance: 100, bill: 0, soft: 50 },
  ]);
  const f = buildIntelligenceFacts(
    intelligenceDecision(p, 'reserve', {
      transfers: [],
      alternativeDestinationAccountId: 'account-0',
    }),
  );
  expect(f.comparison?.incrementalSoftReserveConsumptionCents).toBe(30);
  expect(buildClaims(f).some((c) => c.kind === 'RESERVE_USE')).toBe(true);
});
test('existing and newly introduced risks and unresolved evidence remain separate', () => {
  const s = revised();
  s.evidence = [
    {
      id: 'pending',
      businessId: s.businessId,
      matchedObligationId: 'bill-a',
      material: true,
      status: 'PENDING_REVIEW',
    },
  ];
  const f = buildIntelligenceFacts(intelligenceDecision(s));
  expect(f.proposal).toMatchObject({
    baseline: { totalFundingGapCents: 400000 },
    selectionEligibility: 'BLOCKED',
    exposureChanges: {
      preExistingRemaining: { totalAmountCents: 0 },
      newlyExposed: { totalAmountCents: 1500000 },
    },
  });
  expect(buildClaims(f)).toContainEqual(
    expect.objectContaining({ kind: 'EVIDENCE', mandatory: true }),
  );
});
test.each(['invalid', 'prohibited'])('%s proposals stay diagnostic', (kind) => {
  const d = intelligenceDecision(revised(), 'bad', {
    transfers: [
      {
        sourceAccountId: kind === 'invalid' ? 'missing' : 'B',
        destinationAccountId: 'A',
        amountCents: 500000,
      },
    ],
    alternativeDestinationAccountId: 'B',
  });
  const f = buildIntelligenceFacts(d);
  expect(f.proposal.selectionEligibility).toBe('BLOCKED');
  expect(buildClaims(f)).toContainEqual(
    expect.objectContaining({ kind: 'RESTRICTION', mandatory: true, scope: 'PROPOSAL' }),
  );
});
test('rejects a stored original-only or unknown comparison', () => {
  const d = saved();
  for (const id of [d.results.plans[0]!.id, 'unknown'])
    expect(() => buildIntelligenceFacts(d, id)).toThrow('INTELLIGENCE_COMPARISON_NOT_FOUND');
});
test.each([
  'unknown',
  'duplicate',
  'cross-plan',
  'missing coverage',
  'malformed',
  'oversized',
  'unexpected keys',
])('invalid provider output is atomically replaced: %s', async (kind) => {
  const provider: IntelligenceProvider = {
    origin: 'MOCK' as const,
    identity: 'invalid',
    async order({ claims }) {
      const objective = claims.find((c) => c.kind === 'OBJECTIVE')!.id;
      const comparison = claims.find((c) => c.kind === 'COMPARISON')!.id;
      return {
        unknown: ordering([objective, 'unknown']),
        duplicate: ordering([objective, objective]),
        'cross-plan': ordering([objective, comparison]),
        'missing coverage': ordering([objective], 'COMPARISON'),
        malformed: '{',
        oversized: ' '.repeat(4097),
        'unexpected keys': JSON.stringify({
          ...JSON.parse(ordering([objective])),
          amountCents: 123,
        }),
      }[kind]!;
    },
  };
  expect(await run(undefined, provider)).toMatchObject({
    origin: 'DETERMINISTIC',
    fallbackReason: 'INVALID_OUTPUT',
  });
});
test('provider cannot remove warnings and its mutable input is isolated', async () => {
  const provider: IntelligenceProvider = {
    origin: 'MOCK' as const,
    identity: 'prioritize',
    async order(input) {
      const primary = input.claims.find((c) => c.kind === 'OBJECTIVE')!;
      input.claims.splice(0);
      return ordering([primary.id]);
    },
  };
  const value = await run(undefined, provider);
  expect(value.origin).toBe('MOCK');
  expect(value.mandatoryWarnings.map((c) => c.kind)).toContain('NEW_GAP');
  for (const c of value.mandatoryWarnings) expect(value.sections).toContain(c);
});
test('disabled, unavailable and oversized input retain deterministic facts', async () => {
  const provider = {
    origin: 'MOCK' as const,
    identity: 'failed',
    order: vi.fn(async () => {
      throw Error('private');
    }),
  };
  expect(await run()).toMatchObject({ fallbackReason: 'PROVIDER_DISABLED' });
  expect(await run(undefined, provider)).toMatchObject({ fallbackReason: 'PROVIDER_UNAVAILABLE' });
  const s = revised();
  s.evidence = Array.from({ length: 500 }, (_, i) => ({
    id: 'pending-' + i,
    businessId: s.businessId,
    matchedObligationId: 'bill-a',
    material: true,
    status: 'PENDING_REVIEW',
  }));
  const value = await run(undefined, provider, intelligenceDecision(s));
  expect(value).toMatchObject({
    fallbackReason: 'INPUT_LIMIT',
    facts: { pendingEvidence: expect.any(Array) },
  });
  expect(value.facts.pendingEvidence).toHaveLength(500);
  expect(provider.order).toHaveBeenCalledTimes(1);
});
test('cache expiry and FIFO eviction keep at most 64 entries, scoped by business, decision and resolved plan', async () => {
  let now = 0;
  const runtime = createIntelligenceRuntime(() => now);
  const provider = {
    origin: 'MOCK' as const,
    identity: 'counted',
    order: vi.fn(mockIntelligenceProvider.order),
  };
  const snapshot = portfolio([
    { balance: 0, bill: 50 },
    { balance: 40, bill: 0, soft: 40 },
    { balance: 60, bill: 0, soft: 60 },
  ]);
  const d = intelligenceDecision(snapshot, 'ranked', {
    transfers: [],
    alternativeDestinationAccountId: 'account-0',
  });
  const first = await run(runtime, provider, d);
  const input = { expectedSnapshotVersion: d.snapshotVersion };
  await run(runtime, provider, d, 'business-a', {
    ...input,
    comparisonPlanId: first.comparisonPlanId,
  });
  expect(provider.order).toHaveBeenCalledTimes(1);
  await run(runtime, provider, d, 'business-b');
  if (!d.results.alternatives?.valid || !d.results.alternatives.candidates[1])
    throw Error('Expected two ranked alternatives');
  const other = planId(d.results.alternatives.candidates[1].transfers);
  expect(
    (await run(runtime, provider, d, 'business-a', { ...input, comparisonPlanId: other }))
      .comparisonPlanId,
  ).toBe(other);
  expect(provider.order).toHaveBeenCalledTimes(3);
  now = 600000;
  const before = provider.order.mock.calls.length;
  await run(runtime, provider, d);
  expect(provider.order).toHaveBeenCalledTimes(before + 1);
  for (let i = 0; i < 64; i++)
    await run(runtime, provider, intelligenceDecision(revised(), 'other-' + i));
  const size = provider.order.mock.calls.length;
  await run(runtime, provider, d);
  expect(provider.order).toHaveBeenCalledTimes(size + 1);
});
test('coalesces identical work; a timeout retains the slot and late output cannot populate cache', async () => {
  const runtime = createIntelligenceRuntime(Date.now, 15);
  const reply = deferred<string>();
  const entered = deferred<void>();
  const provider = {
    origin: 'MOCK' as const,
    identity: 'held',
    order: vi.fn<IntelligenceProvider['order']>(async () => {
      entered.resolve();
      return reply.promise;
    }),
  };
  const first = run(runtime, provider);
  await entered.promise;
  const second = run(runtime, provider);
  const other = intelligenceDecision(revised(), 'other');
  expect(await run(runtime, provider, other)).toMatchObject({ fallbackReason: 'PROVIDER_BUSY' });
  for (const p of [first, second])
    expect(await p).toMatchObject({ fallbackReason: 'PROVIDER_TIMEOUT' });
  expect(await run(runtime, provider)).toMatchObject({ fallbackReason: 'PROVIDER_BUSY' });
  const primary = buildClaims(buildIntelligenceFacts(saved())).find((c) => c.kind === 'OBJECTIVE')!;
  reply.resolve(ordering([primary.id]));
  await vi.waitFor(async () => {
    provider.order.mockImplementation(mockIntelligenceProvider.order);
    expect(await run(runtime, provider)).toMatchObject({ origin: 'MOCK' });
  });
  expect(provider.order).toHaveBeenCalledTimes(2);
});
test('cache-hit delivery checks freshness again', async () => {
  const runtime = createIntelligenceRuntime();
  const provider = {
    origin: 'MOCK' as const,
    identity: 'cache',
    order: vi.fn(mockIntelligenceProvider.order),
  };
  const d = saved();
  await run(runtime, provider, d);
  const read = vi.fn().mockResolvedValueOnce(d).mockRejectedValue(new Error('STALE_SNAPSHOT'));
  await expect(runtime('business-a', d.id, request, read, provider)).rejects.toThrow(
    'STALE_SNAPSHOT',
  );
  expect(provider.order).toHaveBeenCalledTimes(1);
});

test('successful identical requests share one provider ordering and each rechecks freshness', async () => {
  const runtime = createIntelligenceRuntime();
  const paused = deferred<void>();
  const entered = deferred<void>();
  const d = saved();
  const provider = {
    origin: 'MOCK' as const,
    identity: 'shared',
    order: vi.fn<IntelligenceProvider['order']>(async (input, signal) => {
      entered.resolve();
      await paused.promise;
      return mockIntelligenceProvider.order(input, signal);
    }),
  };
  const a = vi.fn(async () => d),
    b = vi.fn(async () => d);
  const first = runtime('coalesced', d.id, request, a, provider);
  await entered.promise;
  const second = runtime('coalesced', d.id, request, b, provider);
  paused.resolve();
  expect(await first).toEqual(await second);
  expect(provider.order).toHaveBeenCalledTimes(1);
  expect(a).toHaveBeenCalledTimes(3);
  expect(b).toHaveBeenCalledTimes(2);
});

test('a claim ID from another decision cannot become a current assertion', async () => {
  const other = intelligenceDecision(revised(), 'other-decision');
  const foreign = buildClaims(buildIntelligenceFacts(other)).find((c) => c.kind === 'OBJECTIVE')!;
  const provider = {
    origin: 'MOCK' as const,
    identity: 'foreign',
    order: async () => ordering([foreign.id]),
  };
  expect(await run(undefined, provider)).toMatchObject({ fallbackReason: 'INVALID_OUTPUT' });
});

test.each(['milestone only', 'RECEIVED', 'CANCELLED', 'EXPECTED'] as const)(
  'grounds dependency explanations in the engine exposure for %s',
  (status) => {
    const s = revised();
    if (status === 'milestone only') {
      s.dependencies = s.dependencies.filter((edge) => edge.toNodeType !== 'RECEIPT');
      s.expectedReceipts = [];
    } else s.expectedReceipts = s.expectedReceipts.map((receipt) => ({ ...receipt, status }));
    const f = buildIntelligenceFacts(intelligenceDecision(s));
    const claim = buildClaims(f).find((c) => c.kind === 'DEPENDENCIES' && c.scope === 'PROPOSAL')!;
    expect(claim.text).toContain('potentially affected obligations');
    expect(claim.text).toContain('affected milestone');
    expect(claim.factPaths).toEqual(['proposal.postTransferExposure']);
    expect(claim.text).toContain(
      status === 'EXPECTED'
        ? 'paths also reach expected receipts with contingent exposure'
        : 'No active path to an expected receipt was identified',
    );
    expect(f.proposal.valid && f.proposal.postTransferExposure?.receipts.receiptIds.length).toBe(
      status === 'EXPECTED' ? 1 : 0,
    );
  },
);

test('the mandatory comparison keeps matched funding objectives and different risks visible with minimum provider coverage', async () => {
  const provider: IntelligenceProvider = {
    origin: 'MOCK' as const,
    identity: 'minimum',
    async order({ claims }) {
      return ordering([claims.find((c) => c.kind === 'OBJECTIVE')!.id]);
    },
  };
  const d = saved();
  const r = await run(undefined, provider, d);
  expect(r.origin).toBe('MOCK');
  const comparison = r.sections.find((c) => c.kind === 'COMPARISON')!;
  expect(comparison).toMatchObject({ mandatory: true, planId: r.comparisonPlanId });
  expect(comparison.planId).toBe(d.results.plans.find((p) => p.roles.includes('ALTERNATIVE'))!.id);
  for (const statement of [
    'Proposal transfers: USD 4,000.00 from A to B',
    'Stored alternative transfers: USD 2,000.00 from A to B; USD 2,000.00 from C to B',
    'Both plans close the USD 4,000.00 target gap at account B',
    'account A gap USD 0.00 to USD 2,000.00 (obligation shortfall USD 0.00 to USD 2,000.00',
    'Newly exposed expected receipts: USD 15,000.00.',
    'The alternative introduces no new or worsened funding gaps. Newly exposed expected receipts: USD 0.00.',
    'The alternative introduces no additional obligation shortfall.',
  ])
    expect(comparison.text).toContain(statement);
  expect(r.sections.some((c) => c.kind === 'DEPENDENCIES')).toBe(false);
});

test('partial alternatives state their uncovered balance without claiming closure', () => {
  const f = buildIntelligenceFacts(intelligenceDecision(restricted()));
  const claim = buildClaims(f).find((c) => c.kind === 'COMPARISON')!;
  expect(claim.text).toContain('leaves USD 4,000.00');
  expect(claim.text).not.toContain('Both plans close');
  expect(buildClaims(f)).toContainEqual(
    expect.objectContaining({ kind: 'RESIDUAL_GAP', scope: 'COMPARISON', mandatory: true }),
  );
});

test('different destinations do not establish a shared objective', () => {
  const s = revised();
  s.policy.transferPermissions = [
    ...s.policy.transferPermissions,
    { sourceAccountId: 'B', destinationAccountId: 'C', allowed: true },
  ];
  const f = buildIntelligenceFacts(
    intelligenceDecision(s, 'different', {
      transfers: [{ sourceAccountId: 'B', destinationAccountId: 'C', amountCents: 10_000 }],
      alternativeDestinationAccountId: 'B',
    }),
  );
  expect(f.proposal).toMatchObject({ valid: true, movement: 'ALLOWED' });
  expect(f.objectiveAccountId).toBe('C');
  expect(f.alternatives?.destinationAccountId).toBe('B');
  const text = buildClaims(f).find((c) => c.kind === 'COMPARISON')!.text;
  expect(text).toContain('do not establish a comparable funding objective');
  expect(text).not.toMatch(/Both plans close|shared target/);
});

test.each(['MOCK', 'DETERMINISTIC'] as const)(
  'public response contract validates %s and rejects inconsistent or provider-only payloads',
  async (origin) => {
    const r = await run(undefined, origin === 'MOCK' ? mockIntelligenceProvider : undefined);
    expect(intelligenceResponseSchema.parse(r)).toEqual(r);
    expect(r).toMatchObject({
      origin,
      version: intelligenceResponseVersion,
      focus: origin === 'MOCK' ? 'PROPOSAL' : null,
      fallbackReason: origin === 'MOCK' ? null : 'PROVIDER_DISABLED',
      sections: expect.any(Array),
      mandatoryWarnings: expect.any(Array),
      limitations: expect.any(Array),
    });
    expect(intelligenceResponseSchema.safeParse({ ...r, comparisonPlanId: null }).success).toBe(
      false,
    );
    expect(
      intelligenceResponseSchema.safeParse({ ...r, facts: { ...r.facts, rawSource: 'unexpected' } })
        .success,
    ).toBe(false);
    expect(
      intelligenceResponseSchema.safeParse({
        ...r,
        fallbackReason: origin === 'MOCK' ? 'PROVIDER_DISABLED' : null,
      }).success,
    ).toBe(false);
    expect(
      intelligenceResponseSchema.safeParse(JSON.parse(ordering([r.sections[0]!.id]))).success,
    ).toBe(false);
  },
);
