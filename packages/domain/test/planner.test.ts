import { describe, expect, test } from 'vitest';
import { evaluateTransfers, generateFundingAlternatives } from '../src/index.js';
import { deepFreeze, evaluate, funding, mainSnapshot, must, transfer } from './helpers.js';
import { plan, portfolio, restricted, revised } from './planner.helpers.js';

const amounts = (s: ReturnType<typeof plan>) =>
  s.candidates.map((c) => c.transfers.map((t) => [t.sourceAccountId, t.amountCents]));

describe('planner acceptance', () => {
  test('generates the revised main split, conserves $23k and keeps receipt exposure clear', () => {
    const s = revised();
    const result = plan(s);
    expect(result).toMatchObject({
      engineVersion: 'm2b.0',
      snapshotVersion: 2,
      policyVersion: 1,
      targetGapCents: 400_000,
      maximumFundableCents: 400_000,
      status: 'FULL_PLAN',
      selectionEligibility: 'ELIGIBLE',
      residualTargetGapCents: 0,
      rejectedCandidates: [],
    });
    expect(amounts(result)).toEqual([
      [
        ['A', 200_000],
        ['C', 200_000],
      ],
    ]);
    const candidate = must(result.candidates[0]);
    expect(candidate.evaluation).toEqual(evaluateTransfers(s, { transfers: candidate.transfers }));
    expect(candidate.evaluation.postTransfer).toMatchObject({
      totalSettledCents: 2_300_000,
      totalFundingGapCents: 0,
      totalObligationShortfallCents: 0,
    });
    expect(candidate.evaluation.postTransferExposure?.receipts.totalAmountCents).toBe(0);
    expect(result.donors.map((d) => d.accountId)).toEqual(['A', 'C']);
  });

  test('restricted maximum is $2k, with $4k residual and acknowledgement required', () => {
    const result = plan(restricted());
    expect(result).toMatchObject({
      status: 'PARTIAL_PLAN',
      fundedAmountCents: 200_000,
      maximumFundableCents: 200_000,
      residualTargetGapCents: 400_000,
      selectionEligibility: 'REQUIRES_GAP_ACKNOWLEDGEMENT',
    });
    expect(amounts(result)).toEqual([[['A', 200_000]]]);
    expect(result.donors[1]).toMatchObject({
      accountId: 'C',
      rawSurplusCents: 500_000,
      permittedCapacityCents: 0,
      exclusionReasons: ['TRANSFER_PERMISSION_MISSING'],
    });
    expect(result.candidates[0]?.evaluation.postTransfer?.totalFundingGapCents).toBe(400_000);
  });

  test('soft-reserve scenario preserves A buffer by funding A $1k plus C $5k', () => {
    const s = restricted();
    s.policy.transferPermissions.push({
      sourceAccountId: 'C',
      destinationAccountId: 'B',
      allowed: true,
    });
    must(s.policy.reserves[0]).softReserveCents = 100_000;
    const result = plan(s);
    expect(amounts(result)).toEqual([
      [
        ['A', 100_000],
        ['C', 500_000],
      ],
    ]);
    expect(result.candidates[0]?.incrementalSoftReserveConsumptionCents).toBe(0);
    expect(result.status).toBe('FULL_PLAN');
  });

  test('target comes from original baseline, regardless of requested/rejected transfer', () => {
    const s = revised();
    const rejected = evaluate(s, transfer(500_000));
    expect(rejected.selectionEligibility).toBe('BLOCKED');
    expect(rejected.postTransfer?.accounts[1]?.fundingGapCents).toBe(0);
    const result = generateFundingAlternatives(s, {
      destinationAccountId: 'B',
      amountCents: 500_000,
      postTransfer: rejected.postTransfer,
    });
    expect(result).toMatchObject({ targetGapCents: 400_000, fundedAmountCents: 400_000 });
    expect(result).toEqual(plan(s));
  });

  test('FULL_PLAN covers only the destination and preserves unrelated existing gaps and exposure', () => {
    const s = mainSnapshot();
    must(s.obligations[2]).outstandingAmountCents = 900_000;
    must(s.dependencies[0]).fromNodeId = 'bill-c';
    const result = plan(s);
    expect(result).toMatchObject({
      status: 'FULL_PLAN',
      residualTargetGapCents: 0,
      selectionEligibility: 'REQUIRES_GAP_ACKNOWLEDGEMENT',
    });
    const evaluation = must(result.candidates[0]).evaluation;
    expect(evaluation.postTransfer?.totalFundingGapCents).toBe(100_000);
    expect(evaluation.postTransfer?.accounts[2]?.fundingGapCents).toBe(100_000);
    expect(evaluation.exposureChanges?.preExistingRemaining.totalAmountCents).toBe(1_500_000);
    expect(evaluation.exposureChanges?.newlyExposed.totalAmountCents).toBe(0);
    expect(result.donors[1]?.exclusionReasons).toContain('INSUFFICIENT_SURPLUS');
  });

  test('no baseline need returns no transfers while retaining unrelated portfolio gaps', () => {
    const result = plan(mainSnapshot(), 'A');
    expect(result).toMatchObject({
      status: 'NO_FUNDING_NEEDED',
      coverage: 'NO_FUNDING_NEEDED',
      targetGapCents: 0,
      fundedAmountCents: 0,
      residualTargetGapCents: 0,
      candidates: [],
      selectionEligibility: 'BLOCKED',
    });
    expect(result.baseline.totalFundingGapCents).toBe(400_000);
  });

  test('no eligible donor differs from no funding need', () => {
    const s = revised();
    s.policy.transferPermissions = [];
    expect(plan(s)).toMatchObject({
      status: 'NO_PLAN_FOUND',
      targetGapCents: 400_000,
      maximumFundableCents: 0,
      residualTargetGapCents: 400_000,
      candidates: [],
      selectionEligibility: 'BLOCKED',
    });
  });

  test.each(['MISSING', 'DENY', 'RESTRICTED', 'REVERSE'] as const)(
    'reports exclusion for %s without using available cash',
    (kind) => {
      const s = portfolio([
        { balance: 0, bill: 100 },
        { balance: 100, bill: 0 },
      ]);
      if (kind === 'MISSING') s.policy.transferPermissions = [];
      if (kind === 'DENY') must(s.policy.transferPermissions[0]).allowed = false;
      if (kind === 'RESTRICTED') must(s.accounts[1]).outgoingTransfersAllowed = false;
      if (kind === 'REVERSE')
        s.policy.transferPermissions = [
          { sourceAccountId: 'account-0', destinationAccountId: 'account-1', allowed: true },
        ];
      const result = plan(s, 'account-0');
      expect(result.status).toBe('NO_PLAN_FOUND');
      expect(result.donors[0]?.exclusionReasons).toEqual([
        kind === 'DENY'
          ? 'TRANSFER_PERMISSION_DENIED'
          : kind === 'RESTRICTED'
            ? 'OUTGOING_TRANSFERS_RESTRICTED'
            : 'TRANSFER_PERMISSION_MISSING',
      ]);
    },
  );

  test('reports simultaneous donor exclusions and never uses existing gap accounts', () => {
    const s = portfolio([
      { balance: 0, bill: 100 },
      { balance: 20, bill: 30, outgoing: false, permission: 'DENY' },
    ]);
    const result = plan(s, 'account-0');
    expect(result.donors[0]).toMatchObject({
      permittedCapacityCents: 0,
      exclusionReasons: [
        'INSUFFICIENT_SURPLUS',
        'OUTGOING_TRANSFERS_RESTRICTED',
        'TRANSFER_PERMISSION_DENIED',
      ],
    });
  });

  test('hard reserves remain additional to bills; destination reserve gap is a target', () => {
    const s = portfolio([
      { balance: 50, bill: 50, hard: 40 },
      { balance: 100, bill: 50, hard: 30 },
    ]);
    const result = plan(s, 'account-0');
    expect(result).toMatchObject({
      targetGapCents: 40,
      fundedAmountCents: 20,
      residualTargetGapCents: 20,
    });
    expect(result.candidates[0]?.evaluation.postTransfer?.accounts[1]).toMatchObject({
      settledBalanceCents: 80,
      committedCents: 50,
      hardReserveCents: 30,
      fundingGapCents: 0,
    });
  });

  test('soft buffers consumed only after every preferred donor is exhausted; allocations merge', () => {
    const s = portfolio([
      { balance: 0, bill: 150 },
      { balance: 100, bill: 0, soft: 50 },
      { balance: 100, bill: 0, soft: 50 },
    ]);
    const result = plan(s, 'account-0');
    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0]?.transfers.map((t) => t.amountCents)).toEqual([100, 50]);
    expect(result.candidates[0]?.incrementalSoftReserveConsumptionCents).toBe(50);
    expect(result.candidates[0]?.softReserveConsumption).toEqual([
      { accountId: 'account-1', beforeBufferCents: 50, afterBufferCents: 0, consumedCents: 50 },
      { accountId: 'account-2', beforeBufferCents: 50, afterBufferCents: 50, consumedCents: 0 },
    ]);
  });

  test('pre-existing soft deficiency is not charged as new buffer consumption', () => {
    const result = plan(
      portfolio([
        { balance: 0, bill: 20 },
        { balance: 50, bill: 0, soft: 100 },
      ]),
      'account-0',
    );
    expect(result.candidates[0]?.softReserveConsumption).toEqual([
      { accountId: 'account-1', beforeBufferCents: 50, afterBufferCents: 30, consumedCents: 20 },
    ]);
  });

  test('second-pass capacity order uses remaining capacity and ranking can prefer fewer transfers', () => {
    const s = portfolio([
      { balance: 0, bill: 50 },
      { balance: 40, bill: 0, soft: 40 },
      { balance: 60, bill: 0, soft: 60 },
    ]);
    const result = plan(s, 'account-0');
    expect(result.candidates.map((c) => c.transfers.length)).toEqual([1, 2]);
    expect(result.candidates[0]?.transfers[0]).toMatchObject({
      sourceAccountId: 'account-2',
      amountCents: 50,
    });
    expect(result.candidates.every((c) => c.incrementalSoftReserveConsumptionCents === 50)).toBe(
      true,
    );
  });

  test('equal ranked metrics use numeric cents in canonical lexicographic tie break', () => {
    const result = plan(
      portfolio([
        { balance: 0, bill: 100 },
        { balance: 20, bill: 0 },
        { balance: 91, bill: 0 },
      ]),
      'account-0',
    );
    expect(result.candidates.map((c) => c.transfers.map((t) => t.amountCents))).toEqual([
      [9, 91],
      [20, 80],
    ]);
  });

  test('source IDs break equal ranking and equal capacity ties deterministically', () => {
    const result = plan(
      portfolio([
        { balance: 0, bill: 5 },
        { balance: 2, bill: 0 },
        { balance: 3, bill: 0 },
        { balance: 3, bill: 0 },
      ]),
      'account-0',
    );
    expect(result.candidates.map((c) => c.transfers.map((t) => t.sourceAccountId))).toEqual([
      ['account-1', 'account-2'],
      ['account-2', 'account-3'],
    ]);
  });

  test.each(['EXPECTED', 'RECEIVED', 'CANCELLED'] as const)(
    'receipt %s cannot increase donor capacity',
    (status) => {
      const s = revised();
      const before = plan(s);
      Object.assign(must(s.expectedReceipts[0]), { amountCents: Number.MAX_SAFE_INTEGER, status });
      expect(plan(s)).toEqual(before);
    },
  );

  test.each(['evidence', 'unknownDate'] as const)(
    '%s retains diagnostics but blocks selection',
    (kind) => {
      const s = revised();
      if (kind === 'evidence')
        s.evidence = [
          {
            id: 'pending',
            businessId: s.businessId,
            matchedObligationId: 'bill-a',
            status: 'PENDING_REVIEW',
            material: true,
          },
        ];
      else must(s.obligations[0]).dueDate = null;
      const result = plan(s);
      expect(result).toMatchObject({
        status: 'BLOCKED_BY_EVIDENCE',
        coverage: 'FULL_PLAN',
        fundedAmountCents: 400_000,
        selectionEligibility: 'BLOCKED',
      });
      expect(result.uncertainties[0]?.code).toBe(
        kind === 'evidence' ? 'UNRESOLVED_MATERIAL_EVIDENCE' : 'UNKNOWN_OBLIGATION_DUE_DATE',
      );
      expect(result.candidates.every((c) => c.evaluation.selectionEligibility === 'BLOCKED')).toBe(
        true,
      );
      expect(result.candidates[0]?.evaluation.findings).toEqual(
        expect.arrayContaining([...result.uncertainties]),
      );
    },
  );

  test('uncertainty remains visible for no-plan and no-need results', () => {
    const s = revised();
    must(s.obligations[0]).dueDate = null;
    s.policy.transferPermissions = [];
    expect(plan(s)).toMatchObject({ status: 'BLOCKED_BY_EVIDENCE', coverage: 'NO_PLAN_FOUND' });
    expect(plan(s, 'A')).toMatchObject({
      status: 'BLOCKED_BY_EVIDENCE',
      coverage: 'NO_FUNDING_NEEDED',
    });
  });

  test('single-account snapshot has no donors or fabricated plan', () => {
    expect(plan(portfolio([{ balance: 0, bill: 100 }]), 'account-0')).toMatchObject({
      donors: [],
      candidates: [],
      status: 'NO_PLAN_FOUND',
      residualTargetGapCents: 100,
    });
  });

  test('maximum safe total cash and cents transfer remain exact', () => {
    const max = Number.MAX_SAFE_INTEGER;
    const result = plan(
      portfolio([
        { balance: 0, bill: max },
        { balance: max - 1, bill: 0 },
        { balance: 1, bill: 0 },
      ]),
      'account-0',
    );
    expect(result).toMatchObject({
      targetGapCents: max,
      maximumFundableCents: max,
      fundedAmountCents: max,
      residualTargetGapCents: 0,
    });
    expect(result.candidates[0]?.evaluation.postTransfer?.totalSettledCents).toBe(max);
  });

  test('unused soft reserve totals need not fit in a monetary aggregate', () => {
    const max = Number.MAX_SAFE_INTEGER;
    const result = plan(
      portfolio([
        { balance: 0, bill: 3 },
        { balance: 1, bill: 0, soft: max },
        { balance: 2, bill: 0, soft: max },
      ]),
      'account-0',
    );
    expect(result.candidates[0]?.incrementalSoftReserveConsumptionCents).toBe(3);
  });

  test('one-cent gap is filled without overfunding or zero transfers', () => {
    const result = plan(
      portfolio([
        { balance: 99, bill: 100 },
        { balance: 1_000, bill: 0 },
      ]),
      'account-0',
    );
    expect(result.candidates[0]?.transfers.map((t) => t.amountCents)).toEqual([1]);
  });

  test('inputs remain immutable and outputs match independent evaluator revalidation', () => {
    const s = revised();
    const request = { destinationAccountId: 'B' };
    const before = JSON.stringify([s, request]);
    const baseline = funding(s);
    const result = generateFundingAlternatives(deepFreeze(s), deepFreeze(request));
    expect(result.valid).toBe(true);
    expect(JSON.stringify([s, request])).toBe(before);
    expect(funding(s)).toEqual(baseline);
  });
});

describe('planner validation', () => {
  test.each([
    null,
    undefined,
    [],
    'B',
    {},
    { destinationAccountId: null },
    { destinationAccountId: 2 },
    { destinationAccountId: 'bad id' },
    { destinationAccountId: 'B\n' },
    { destinationAccountId: 'B\u2028' },
  ])('rejects malformed request %#', (request) => {
    expect(generateFundingAlternatives(mainSnapshot(), request)).toMatchObject({
      valid: false,
      selectionEligibility: 'BLOCKED',
    });
  });
  test.each(['missing', 'bill-a', 'project-a', 'receipt-a', 'milestone-a'])(
    'rejects unknown account %s',
    (destinationAccountId) => {
      expect(generateFundingAlternatives(mainSnapshot(), { destinationAccountId })).toMatchObject({
        valid: false,
        issues: [{ code: 'UNKNOWN_REFERENCE', path: 'request.destinationAccountId' }],
      });
    },
  );
  test.each([null, {}, { accounts: [] }])('rejects malformed snapshot %#', (s) => {
    expect(generateFundingAlternatives(s, { destinationAccountId: 'B' })).toMatchObject({
      valid: false,
      selectionEligibility: 'BLOCKED',
    });
  });
  test('does not bypass graph validation', () => {
    const s = revised();
    must(s.dependencies[0]).toNodeId = 'missing';
    expect(generateFundingAlternatives(s, { destinationAccountId: 'B' })).toMatchObject({
      valid: false,
      issues: [{ code: 'UNKNOWN_REFERENCE' }],
    });
  });
  test.each([-1, -0, 0.5, Number.MAX_SAFE_INTEGER + 1, Infinity, NaN])(
    'rejects unsafe balance %s',
    (amount) => {
      const s = revised();
      must(s.accounts[0]).settledBalanceCents = amount;
      expect(generateFundingAlternatives(s, { destinationAccountId: 'B' })).toMatchObject({
        valid: false,
        issues: [{ code: 'INVALID_MONEY' }],
      });
    },
  );
  test('checked original portfolio aggregates reject overflow', () => {
    const s = portfolio([
      { balance: 0, bill: 100 },
      { balance: Number.MAX_SAFE_INTEGER, bill: 0 },
      { balance: 1, bill: 0 },
    ]);
    expect(generateFundingAlternatives(s, { destinationAccountId: 'account-0' })).toMatchObject({
      valid: false,
      issues: [{ code: 'MONEY_OVERFLOW' }],
    });
  });
});
