import { describe, expect, test } from 'vitest';
import { evaluateSnapshot, evaluateTransfers } from '../src/index.js';
import type { DependencyEdge, ReasonCode } from '../src/index.js';
import { deepFreeze, evaluate, funding, mainSnapshot, must, transfer } from './helpers.js';

type Snapshot = ReturnType<typeof mainSnapshot>;
function milestone(s: Snapshot, id: string, status: 'PENDING' | 'COMPLETED' = 'PENDING') {
  s.milestones.push({ ...must(s.milestones[0]), id, status });
}
function edge(id: string, fromNodeId: string, toNodeId: string, receipt = false): DependencyEdge {
  return {
    id,
    businessId: 'business-demo',
    fromNodeId,
    toNodeId,
    fromNodeType: 'MILESTONE',
    toNodeType: receipt ? 'RECEIPT' : 'MILESTONE',
    relationship: 'COMPLETION_PREREQUISITE',
  };
}
function revised() {
  const s = mainSnapshot();
  must(s.obligations[0]).outstandingAmountCents = 1_000_000;
  s.version = 2;
  return s;
}
function active(s: Snapshot) {
  return must(evaluate(s).postTransferExposure ?? undefined);
}

describe('downstream exposure', () => {
  test('recorded main scenario has no new Kitchen exposure; revised bill exposes $15k once', () => {
    const recorded = evaluate(mainSnapshot());
    expect(recorded.baselineExposure.potentiallyAffectedObligationIds).toEqual(['bill-b']);
    expect(recorded.exposureChanges?.newlyExposed).toEqual({ receiptIds: [], totalAmountCents: 0 });
    expect(recorded.postTransferExposure?.potentiallyAffectedObligationIds).toEqual([]);
    const result = evaluate(revised());
    expect(result.engineVersion).toBe('m2b.0');
    expect(result.postTransfer?.accounts[0]?.obligationShortfallCents).toBe(200_000);
    expect(result.postTransferExposure).toEqual({
      potentiallyAffectedObligationIds: ['bill-a'],
      affectedMilestoneIds: ['milestone-a'],
      receipts: { receiptIds: ['receipt-a'], totalAmountCents: 1_500_000 },
      dependencies: funding(revised()).snapshot.dependencies,
    });
    expect(result.exposureChanges).toEqual({
      newlyExposed: { receiptIds: ['receipt-a'], totalAmountCents: 1_500_000 },
      preExistingRemaining: { receiptIds: [], totalAmountCents: 0 },
      noLongerIdentified: { receiptIds: [], totalAmountCents: 0 },
    });
  });

  test('manually supplied split funds all obligations without receipt exposure', () => {
    const result = evaluate(revised(), {
      transfers: [must(transfer(200_000).transfers[0]), must(transfer(200_000, 'C').transfers[0])],
    });
    expect(result.postTransfer?.totalObligationShortfallCents).toBe(0);
    expect(result.postTransferExposure?.receipts.totalAmountCents).toBe(0);
    expect(result.selectionEligibility).toBe('ELIGIBLE');
  });

  test('diamond paths and multiple potentially affected bills retain explanations but count receipt once', () => {
    const s = revised();
    milestone(s, 'middle');
    s.dependencies.push(
      edge('via-middle', 'milestone-a', 'middle'),
      edge('middle-receipt', 'middle', 'receipt-a', true),
    );
    s.obligations.push({ ...must(s.obligations[0]), id: 'bill-extra', outstandingAmountCents: 1 });
    s.dependencies.push({
      ...must(s.dependencies[0]),
      id: 'extra-bill-edge',
      fromNodeId: 'bill-extra',
    });
    const result = active(s);
    expect(result.potentiallyAffectedObligationIds).toEqual(['bill-a', 'bill-extra']);
    expect(result.affectedMilestoneIds).toEqual(['middle', 'milestone-a']);
    expect(result.dependencies).toHaveLength(5);
    expect(result.receipts).toEqual({ receiptIds: ['receipt-a'], totalAmountCents: 1_500_000 });
  });

  test('worsening a pre-existing shortfall never labels its receipt newly exposed', () => {
    const s = revised();
    must(s.accounts[0]).settledBalanceCents = 900_000;
    const result = evaluate(s);
    expect(result.baselineExposure.receipts.totalAmountCents).toBe(1_500_000);
    expect(result.exposureChanges?.newlyExposed.receiptIds).toEqual([]);
    expect(result.exposureChanges?.preExistingRemaining.receiptIds).toEqual(['receipt-a']);
    expect(result.exposureChanges?.noLongerIdentified.receiptIds).toEqual([]);
    expect(result.gapChanges[0]?.change).toBe('WORSENED');
  });

  test('changing the originating account still leaves the same receipt pre-existing', () => {
    const s = revised();
    s.dependencies.push({
      ...must(s.dependencies[0]),
      id: 'bathroom-prerequisite',
      fromNodeId: 'bill-b',
    });
    const result = evaluate(s);
    expect(result.baselineExposure.potentiallyAffectedObligationIds).toEqual(['bill-b']);
    expect(result.postTransferExposure?.potentiallyAffectedObligationIds).toEqual(['bill-a']);
    expect(result.exposureChanges?.preExistingRemaining.totalAmountCents).toBe(1_500_000);
    expect(result.exposureChanges?.newlyExposed.totalAmountCents).toBe(0);
  });

  test('removes identified exposure when a supplied transfer covers the originating shortfall', () => {
    const s = mainSnapshot();
    must(s.dependencies[0]).fromNodeId = 'bill-b';
    const result = evaluate(s);
    expect(result.exposureChanges?.noLongerIdentified).toEqual({
      receiptIds: ['receipt-a'],
      totalAmountCents: 1_500_000,
    });
    expect(result.postTransferExposure?.receipts.receiptIds).toEqual([]);
  });

  test('completed milestones block incoming paths but do not block independent bypass paths', () => {
    const s = revised();
    milestone(s, 'middle', 'COMPLETED');
    s.dependencies = [
      must(s.dependencies[0]),
      edge('to-middle', 'milestone-a', 'middle'),
      edge('from-middle', 'middle', 'receipt-a', true),
    ];
    expect(active(s).affectedMilestoneIds).toEqual(['milestone-a']);
    expect(active(s).receipts.receiptIds).toEqual([]);
    expect(active(s).dependencies.map((e) => e.id)).toEqual(['dependency-bill-a']);
    s.dependencies.push(edge('bypass', 'milestone-a', 'receipt-a', true));
    expect(active(s).receipts.receiptIds).toEqual(['receipt-a']);
    must(s.milestones[0]).status = 'COMPLETED';
    expect(active(s).affectedMilestoneIds).toEqual([]);
    expect(active(s).receipts.receiptIds).toEqual([]);
  });

  test.each(['RECEIVED', 'CANCELLED'] as const)(
    'excludes %s receipts and their incoming edges',
    (status) => {
      const s = revised();
      must(s.expectedReceipts[0]).status = status;
      expect(active(s).receipts.totalAmountCents).toBe(0);
      expect(active(s).dependencies.map((e) => e.id)).toEqual(['dependency-bill-a']);
    },
  );

  test('reserve deficiency alone creates no obligation or receipt exposure', () => {
    const s = mainSnapshot();
    must(s.policy.reserves[0]).hardReserveCents = 100_000;
    const result = evaluate(s);
    expect(result.postTransfer?.accounts[0]?.reserveDeficiencyCents).toBe(100_000);
    expect(result.postTransferExposure?.potentiallyAffectedObligationIds).toEqual([]);
    expect(result.postTransferExposure?.receipts.receiptIds).toEqual([]);
  });

  test.each([
    ['PAID', '2026-12-01', 1_000_000, false],
    ['CANCELLED', '2026-12-01', 1_000_000, false],
    ['OPEN', '2026-12-01', 0, false],
    ['OPEN', '2026-12-26', 1_000_000, false],
    ['OPEN', '2026-11-01', 1_000_000, true],
    ['OPEN', '2026-12-25', 1_000_000, true],
    ['OPEN', null, 1_000_000, true],
  ] as const)('origin scope: %s %s %i', (status, dueDate, outstandingAmountCents, exposed) => {
    const s = revised();
    Object.assign(must(s.obligations[0]), { status, dueDate, outstandingAmountCents });
    // Independent positive bill ensures an account shortfall even when bill-a is excluded.
    s.obligations.push({
      ...must(s.obligations[0]),
      id: 'other-bill',
      status: 'OPEN',
      dueDate: s.asOf,
      outstandingAmountCents: 1_000_000,
    });
    const result = evaluate(s);
    expect(result.postTransferExposure?.potentiallyAffectedObligationIds.includes('bill-a')).toBe(
      exposed,
    );
    expect(result.postTransferExposure?.receipts.receiptIds).toEqual(exposed ? ['receipt-a'] : []);
    if (dueDate === null) expect(result.selectionEligibility).toBe('BLOCKED');
  });

  test.each([null, '2027-02-01', '2026-11-01'])(
    'receipt and milestone dates do not prune dependency risk: %s',
    (date) => {
      const s = revised();
      must(s.expectedReceipts[0]).expectedDate = date;
      must(s.milestones[0]).targetDate = date;
      expect(active(s).receipts.totalAmountCents).toBe(1_500_000);
    },
  );

  test('empty and disconnected graphs preserve shortfall origins without inventing receipt exposure', () => {
    const s = revised();
    s.dependencies = [];
    expect(active(s)).toMatchObject({
      potentiallyAffectedObligationIds: ['bill-a'],
      affectedMilestoneIds: [],
      receipts: { receiptIds: [] },
      dependencies: [],
    });
    s.milestones = [];
    expect(active(s).receipts.totalAmountCents).toBe(0);
  });

  test('prohibited transfers retain baseline risk and do not fabricate post-transfer comparisons', () => {
    const s = revised();
    must(s.accounts[0]).settledBalanceCents = 900_000;
    s.policy.transferPermissions = [];
    expect(evaluate(s)).toMatchObject({
      movement: 'PROHIBITED',
      baselineExposure: { receipts: { totalAmountCents: 1_500_000 } },
      postTransfer: null,
      postTransferExposure: null,
      exposureChanges: null,
    });
  });

  test.each(['baseline', 'postTransfer'] as const)(
    'checked exposure aggregate rejects %s overflow',
    (phase) => {
      const s = revised();
      must(s.expectedReceipts[0]).amountCents = Number.MAX_SAFE_INTEGER;
      s.expectedReceipts.push({
        ...must(s.expectedReceipts[0]),
        id: 'extra-receipt',
        amountCents: 1,
      });
      s.dependencies.push(edge('extra-receipt-edge', 'milestone-a', 'extra-receipt', true));
      if (phase === 'baseline') must(s.accounts[0]).settledBalanceCents = 900_000;
      else expect(evaluateSnapshot(s).valid).toBe(true);
      expect(evaluateTransfers(s, transfer())).toMatchObject({
        valid: false,
        issues: [{ code: 'MONEY_OVERFLOW' }],
        selectionEligibility: 'BLOCKED',
      });
    },
  );

  test('graph changes cannot change M1 finances, findings or selection; frozen inputs remain intact', () => {
    const s = revised();
    s.evidence.push({
      id: 'pending',
      businessId: s.businessId,
      matchedObligationId: 'bill-a',
      material: true,
      status: 'PENDING_REVIEW',
    });
    const noGraph = evaluate({ ...s, dependencies: [], milestones: [] });
    const before = JSON.stringify(s);
    const result = evaluate(deepFreeze(s));
    for (const key of [
      'baseline',
      'postTransfer',
      'gapChanges',
      'findings',
      'selectionEligibility',
      'movement',
      'funding',
      'evidence',
    ] as const)
      expect(result[key]).toEqual(noGraph[key]);
    expect(result.selectionEligibility).toBe('BLOCKED');
    expect(result.postTransferExposure?.receipts.totalAmountCents).toBe(1_500_000);
    expect(JSON.stringify(s)).toBe(before);
    const normalized = funding(s).snapshot;
    expect(normalized.milestones[0]).not.toBe(s.milestones[0]);
    expect(normalized.dependencies[0]).not.toBe(s.dependencies[0]);
  });
});

describe('graph validation', () => {
  const cases: [string, (s: Snapshot) => unknown, ReasonCode][] = [
    ['missing milestones', (s) => ({ ...s, milestones: undefined }), 'INVALID_SHAPE'],
    ['missing dependencies', (s) => ({ ...s, dependencies: undefined }), 'INVALID_SHAPE'],
    ['null dependencies', (s) => ({ ...s, dependencies: null }), 'INVALID_SHAPE'],
    ['non-array dependencies', (s) => ({ ...s, dependencies: {} }), 'INVALID_SHAPE'],
    ['null edge', (s) => ({ ...s, dependencies: [null] }), 'INVALID_SHAPE'],
    [
      'sparse edges',
      (s) => {
        s.dependencies.length++;
        return s;
      },
      'INVALID_SHAPE',
    ],
    [
      'sparse milestones',
      (s) => {
        s.milestones.length++;
        return s;
      },
      'INVALID_SHAPE',
    ],
    [
      'unknown prerequisite',
      (s) => {
        must(s.dependencies[0]).fromNodeId = 'missing';
        return s;
      },
      'UNKNOWN_REFERENCE',
    ],
    [
      'unknown dependent',
      (s) => {
        must(s.dependencies[0]).toNodeId = 'missing';
        return s;
      },
      'UNKNOWN_REFERENCE',
    ],
    [
      'wrong typed reference',
      (s) => {
        must(s.dependencies[0]).fromNodeId = 'milestone-a';
        return s;
      },
      'UNKNOWN_REFERENCE',
    ],
    [
      'unsupported source type',
      (s) => ({ ...s, dependencies: [{ ...s.dependencies[0], fromNodeType: 'RECEIPT' }] }),
      'INVALID_DEPENDENCY',
    ],
    [
      'unsupported destination type',
      (s) => ({ ...s, dependencies: [{ ...s.dependencies[0], toNodeType: 'ACCOUNT' }] }),
      'INVALID_DEPENDENCY',
    ],
    [
      'obligation to receipt',
      (s) => ({
        ...s,
        dependencies: [{ ...s.dependencies[0], toNodeType: 'RECEIPT', toNodeId: 'receipt-a' }],
      }),
      'INVALID_DEPENDENCY',
    ],
    [
      'unsupported relationship',
      (s) => ({ ...s, dependencies: [{ ...s.dependencies[0], relationship: 'INFERRED' }] }),
      'INVALID_DEPENDENCY',
    ],
    [
      'missing relationship',
      (s) => ({ ...s, dependencies: [{ ...s.dependencies[0], relationship: undefined }] }),
      'INVALID_DEPENDENCY',
    ],
    [
      'duplicate milestone',
      (s) => {
        s.milestones.push(must(s.milestones[0]));
        return s;
      },
      'DUPLICATE_ID',
    ],
    [
      'cross-type duplicate node',
      (s) => {
        must(s.milestones[0]).id = 'bill-a';
        return s;
      },
      'DUPLICATE_ID',
    ],
    [
      'duplicate edge ID',
      (s) => {
        s.dependencies.push(must(s.dependencies[0]));
        return s;
      },
      'DUPLICATE_ID',
    ],
    [
      'duplicate edge different ID',
      (s) => {
        s.dependencies.push({ ...must(s.dependencies[0]), id: 'copy' });
        return s;
      },
      'DUPLICATE_DEPENDENCY',
    ],
    [
      'edge ID collides with node',
      (s) => {
        must(s.dependencies[0]).id = 'milestone-a';
        return s;
      },
      'DUPLICATE_ID',
    ],
    [
      'self-loop',
      (s) => {
        s.dependencies.push(edge('self', 'milestone-a', 'milestone-a'));
        return s;
      },
      'SELF_DEPENDENCY',
    ],
    [
      'foreign milestone',
      (s) => {
        must(s.milestones[0]).businessId = 'foreign';
        return s;
      },
      'BUSINESS_MISMATCH',
    ],
    [
      'foreign edge',
      (s) => {
        must(s.dependencies[0]).businessId = 'foreign';
        return s;
      },
      'BUSINESS_MISMATCH',
    ],
    [
      'foreign receipt',
      (s) => {
        must(s.expectedReceipts[0]).businessId = 'foreign';
        return s;
      },
      'BUSINESS_MISMATCH',
    ],
    [
      'foreign obligation',
      (s) => {
        must(s.obligations[0]).businessId = 'foreign';
        return s;
      },
      'BUSINESS_MISMATCH',
    ],
    [
      'unknown milestone project',
      (s) => {
        must(s.milestones[0]).projectId = 'foreign-project';
        return s;
      },
      'UNKNOWN_REFERENCE',
    ],
    [
      'invalid milestone ID',
      (s) => {
        must(s.milestones[0]).id = 'bad id';
        return s;
      },
      'INVALID_ID',
    ],
    [
      'invalid milestone status',
      (s) => ({ ...s, milestones: [{ ...s.milestones[0], status: 'CANCELLED' }] }),
      'INVALID_STATUS',
    ],
    [
      'invalid target date',
      (s) => {
        must(s.milestones[0]).targetDate = '2026-02-30';
        return s;
      },
      'INVALID_DATE',
    ],
    [
      'missing target date',
      (s) => ({ ...s, milestones: [{ ...s.milestones[0], targetDate: undefined }] }),
      'INVALID_DATE',
    ],
    [
      'blank milestone name',
      (s) => {
        must(s.milestones[0]).name = '  ';
        return s;
      },
      'INVALID_SHAPE',
    ],
    [
      'long milestone name',
      (s) => {
        must(s.milestones[0]).name = 'a'.repeat(201);
        return s;
      },
      'INVALID_SHAPE',
    ],
    [
      'missing milestone name',
      (s) => ({ ...s, milestones: [{ ...s.milestones[0], name: undefined }] }),
      'INVALID_SHAPE',
    ],
  ];
  test.each(cases)('rejects %s', (_label, mutate, code) => {
    const s = mutate(mainSnapshot());
    expect(evaluateSnapshot(s)).toMatchObject({
      valid: false,
      issues: [{ code }],
      selectionEligibility: 'BLOCKED',
    });
    expect(evaluateTransfers(s, transfer())).toMatchObject({ valid: false, issues: [{ code }] });
  });

  test.each([false, true])(
    'rejects cycles including completed and disconnected components: %s',
    (disconnected) => {
      const s = mainSnapshot();
      milestone(s, 'cycle-one', 'COMPLETED');
      milestone(s, 'cycle-two');
      s.dependencies.push(
        edge('cycle-forward', 'cycle-one', 'cycle-two'),
        edge('cycle-backward', 'cycle-two', 'cycle-one'),
      );
      if (!disconnected) s.dependencies.push(edge('cycle-connect', 'milestone-a', 'cycle-one'));
      expect(evaluateSnapshot(s)).toMatchObject({
        valid: false,
        issues: [{ code: 'CYCLIC_DEPENDENCY' }],
      });
    },
  );

  test('long valid chains use iterative validation and traversal without call-stack dependence', () => {
    const s = revised();
    s.dependencies.pop();
    for (let i = 0; i < 12_000; i++) {
      milestone(s, `m-${i}`);
      s.dependencies.push(edge(`e-${i}`, i === 0 ? 'milestone-a' : `m-${i - 1}`, `m-${i}`));
    }
    s.dependencies.push(edge('last-edge', 'm-11999', 'receipt-a', true));
    const result = active(s);
    expect(result.affectedMilestoneIds).toHaveLength(12_001);
    expect(result.receipts.totalAmountCents).toBe(1_500_000);
  });
});
