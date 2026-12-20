import { expect, test } from 'vitest';
import fc from 'fast-check';
import type { DependencyEdge, DownstreamExposure, FinancialSnapshot } from '../src/index.js';
import { evaluateSnapshot } from '../src/index.js';
import { deepFreeze, evaluate, mainSnapshot, must, transfer } from './helpers.js';

const graph = fc
  .record({
    accountCount: fc.integer({ min: 2, max: 6 }),
    milestoneCount: fc.integer({ min: 1, max: 12 }),
    receiptCount: fc.integer({ min: 1, max: 6 }),
    balances: fc.array(fc.integer({ min: 1, max: 100 }), { minLength: 6, maxLength: 6 }),
    amounts: fc.array(fc.integer({ min: 0, max: 100 }), { minLength: 12, maxLength: 12 }),
    completed: fc.array(fc.boolean(), { minLength: 12, maxLength: 12 }),
    billStatuses: fc.array(fc.constantFrom('OPEN', 'PAID', 'CANCELLED'), {
      minLength: 12,
      maxLength: 12,
    }),
    dates: fc.array(fc.constantFrom(null, '2026-11-01', '2026-12-25', '2026-12-26'), {
      minLength: 12,
      maxLength: 12,
    }),
    receiptStatuses: fc.array(fc.constantFrom('EXPECTED', 'RECEIVED', 'CANCELLED'), {
      minLength: 6,
      maxLength: 6,
    }),
    links: fc.array(fc.tuple(fc.integer({ min: 0, max: 100 }), fc.integer({ min: 0, max: 100 })), {
      maxLength: 100,
    }),
  })
  .map((data) => {
    const s = mainSnapshot();
    s.accounts = Array.from({ length: data.accountCount }, (_, i) => ({
      ...must(s.accounts[0]),
      id: `a${i}`,
      settledBalanceCents: must(data.balances[i]),
    }));
    s.policy.reserves = s.accounts.map((a) => ({
      accountId: a.id,
      hardReserveCents: 0,
      softReserveCents: 0,
    }));
    s.policy.transferPermissions = [
      { sourceAccountId: 'a0', destinationAccountId: 'a1', allowed: true },
    ];
    s.obligations = Array.from({ length: data.accountCount * 2 }, (_, i) => ({
      ...must(s.obligations[0]),
      id: `o${i}`,
      fundingAccountId: `a${Math.floor(i / 2)}`,
      outstandingAmountCents: must(data.amounts[i]),
      dueDate: data.dates[i] ?? null,
      status: must(data.billStatuses[i]),
    }));
    s.milestones = Array.from({ length: data.milestoneCount }, (_, i) => ({
      ...must(s.milestones[0]),
      id: `m${i}`,
      status: data.completed[i] ? 'COMPLETED' : 'PENDING',
    }));
    s.expectedReceipts = Array.from({ length: data.receiptCount }, (_, i) => ({
      ...must(s.expectedReceipts[0]),
      id: `r${i}`,
      destinationAccountId: 'a0',
      amountCents: i + 1,
      status: must(data.receiptStatuses[i]),
    }));
    const edges = new Map<string, DependencyEdge>();
    function add(
      fromNodeId: string,
      toNodeId: string,
      types: Pick<DependencyEdge, 'fromNodeType' | 'toNodeType'>,
    ) {
      const id = `e-${fromNodeId}-${toNodeId}`;
      edges.set(id, {
        id,
        businessId: s.businessId,
        fromNodeId,
        toNodeId,
        ...types,
        relationship: 'COMPLETION_PREREQUISITE',
      } as DependencyEdge);
    }
    for (const [a, b] of data.links) {
      add(`o${a % s.obligations.length}`, `m${b % data.milestoneCount}`, {
        fromNodeType: 'OBLIGATION',
        toNodeType: 'MILESTONE',
      });
      add(`m${a % data.milestoneCount}`, `r${b % data.receiptCount}`, {
        fromNodeType: 'MILESTONE',
        toNodeType: 'RECEIPT',
      });
      const left = Math.min(a % data.milestoneCount, b % data.milestoneCount);
      const right = Math.max(a % data.milestoneCount, b % data.milestoneCount);
      if (left !== right)
        add(`m${left}`, `m${right}`, { fromNodeType: 'MILESTONE', toNodeType: 'MILESTONE' });
    }
    s.dependencies = [...edges.values()];
    return s;
  });

// Independent small-graph oracle: repeated whole-edge relaxation, no BFS queue or funding output.
function oracle(s: FinancialSnapshot, balances: ReadonlyMap<string, number>) {
  const included = s.obligations.filter(
    (o) => o.status === 'OPEN' && (o.dueDate === null || o.dueDate <= s.horizonEnd),
  );
  const underfunded = new Set(
    s.accounts
      .filter(
        (a) =>
          included
            .filter((o) => o.fundingAccountId === a.id)
            .reduce((sum, o) => sum + BigInt(o.outstandingAmountCents), 0n) >
          BigInt(must(balances.get(a.id))),
      )
      .map((a) => a.id),
  );
  const origins = included
    .filter((o) => o.outstandingAmountCents > 0 && underfunded.has(o.fundingAccountId))
    .map((o) => o.id);
  const reached = new Set(origins);
  const blocked = new Set([
    ...s.milestones.filter((m) => m.status === 'COMPLETED').map((m) => m.id),
    ...s.expectedReceipts.filter((r) => r.status !== 'EXPECTED').map((r) => r.id),
  ]);
  for (let pass = 0; pass < s.milestones.length + 2; pass++) {
    for (const e of s.dependencies)
      if (reached.has(e.fromNodeId) && !blocked.has(e.toNodeId)) reached.add(e.toNodeId);
  }
  return {
    origins: origins.sort(),
    milestones: s.milestones
      .filter((m) => reached.has(m.id))
      .map((m) => m.id)
      .sort(),
    receipts: s.expectedReceipts
      .filter((r) => reached.has(r.id))
      .map((r) => r.id)
      .sort(),
    edges: s.dependencies
      .filter((e) => reached.has(e.fromNodeId) && !blocked.has(e.toNodeId))
      .map((e) => e.id)
      .sort(),
  };
}
function assertExposure(
  s: FinancialSnapshot,
  balances: ReadonlyMap<string, number>,
  actual: DownstreamExposure,
) {
  const expected = oracle(s, balances);
  expect(actual.potentiallyAffectedObligationIds).toEqual(expected.origins);
  expect(actual.affectedMilestoneIds).toEqual(expected.milestones);
  expect(actual.receipts.receiptIds).toEqual(expected.receipts);
  expect(actual.dependencies.map((e) => e.id)).toEqual(expected.edges);
  const sum = s.expectedReceipts
    .filter((r) => expected.receipts.includes(r.id))
    .reduce((total, r) => total + BigInt(r.amountCents), 0n);
  expect(actual.receipts.totalAmountCents).toBe(Number(sum));
}

test('property: varied DAGs match independent reachability, remain deterministic and preserve finances', () => {
  fc.assert(
    fc.property(graph, (s) => {
      const before = JSON.stringify(s);
      const plan = transfer(1, 'a0', 'a1');
      const result = evaluate(deepFreeze(s), deepFreeze(plan));
      const balances = new Map(s.accounts.map((a) => [a.id, a.settledBalanceCents]));
      assertExposure(s, balances, result.baselineExposure);
      balances.set('a0', must(balances.get('a0')) - 1);
      balances.set('a1', must(balances.get('a1')) + 1);
      assertExposure(s, balances, must(result.postTransferExposure ?? undefined));
      const baselineIds = result.baselineExposure.receipts.receiptIds;
      const postIds = must(result.postTransferExposure ?? undefined).receipts.receiptIds;
      expect(result.exposureChanges?.newlyExposed.receiptIds).toEqual(
        postIds.filter((id) => !baselineIds.includes(id)),
      );
      expect(result.exposureChanges?.preExistingRemaining.receiptIds).toEqual(
        postIds.filter((id) => baselineIds.includes(id)),
      );
      expect(result.exposureChanges?.noLongerIdentified.receiptIds).toEqual(
        baselineIds.filter((id) => !postIds.includes(id)),
      );
      const permuted = structuredClone(s);
      permuted.dependencies.reverse();
      permuted.milestones.reverse();
      permuted.obligations.reverse();
      permuted.expectedReceipts.reverse();
      permuted.accounts.reverse();
      permuted.projects.reverse();
      permuted.policy.reserves.reverse();
      expect(evaluate(permuted, plan)).toEqual(result);
      expect(evaluate(s, plan)).toEqual(result);
      expect(JSON.stringify(s)).toBe(before);
      const noGraph = evaluate({ ...s, dependencies: [], milestones: [] }, plan);
      expect(result.baseline).toEqual(noGraph.baseline);
      expect(result.postTransfer).toEqual(noGraph.postTransfer);
      expect(result.selectionEligibility).toEqual(noGraph.selectionEligibility);
    }),
    { numRuns: 500, seed: 2201 },
  );
});

test('property: cycles of varying lengths are rejected even outside all origin paths', () => {
  fc.assert(
    fc.property(fc.integer({ min: 2, max: 40 }), fc.boolean(), (length, completed) => {
      const s = mainSnapshot();
      for (let i = 0; i < length; i++) {
        s.milestones.push({
          ...must(s.milestones[0]),
          id: `cycle-${i}`,
          status: completed ? 'COMPLETED' : 'PENDING',
        });
        s.dependencies.push({
          id: `cycle-edge-${i}`,
          businessId: s.businessId,
          fromNodeId: `cycle-${i}`,
          toNodeId: `cycle-${(i + 1) % length}`,
          fromNodeType: 'MILESTONE',
          toNodeType: 'MILESTONE',
          relationship: 'COMPLETION_PREREQUISITE',
        });
      }
      expect(evaluateSnapshot(s)).toMatchObject({
        valid: false,
        issues: [{ code: 'CYCLIC_DEPENDENCY' }],
      });
    }),
    { numRuns: 250, seed: 2202 },
  );
});
