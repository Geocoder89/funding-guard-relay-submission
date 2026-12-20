import { describe, expect, test } from 'vitest';
import { evaluateTransfers } from '../src/index.js';
import type { EvidenceRisk, ReasonCode } from '../src/index.js';
import { deepFreeze, evaluate, funding, mainSnapshot, must, transfer } from './helpers.js';

describe('worked financial positions and transfers', () => {
  test('recorded main scenario: A $4k funds B without creating a gap', () => {
    const s = mainSnapshot();
    const result = evaluate(s);
    expect(result).toMatchObject({
      movement: 'ALLOWED',
      funding: 'NO_GAPS',
      selectionEligibility: 'ELIGIBLE',
    });
    expect(
      result.baseline.accounts.map((a) => [
        a.accountId,
        a.committedCents,
        a.fundingGapCents,
        a.rawSurplusCents,
      ]),
    ).toEqual([
      ['A', 800_000, 0, 400_000],
      ['B', 700_000, 400_000, 0],
      ['C', 600_000, 0, 200_000],
    ]);
    expect(result.postTransfer?.accounts.map((a) => a.settledBalanceCents)).toEqual([
      800_000, 700_000, 800_000,
    ]);
    expect(result.postTransfer?.totalSettledCents).toBe(2_300_000);
    expect(result.baseline.totalSettledCents).toBe(2_300_000);
    expect(result.gapChanges).toContainEqual({
      accountId: 'B',
      beforeCents: 400_000,
      afterCents: 0,
      change: 'IMPROVED',
    });
  });

  test('revised $10k bill replaces $8k: original transfer creates $2k obligation risk', () => {
    const s = mainSnapshot();
    must(s.obligations[0]).outstandingAmountCents = 1_000_000;
    s.version = 2;
    const result = evaluate(s);
    expect(result).toMatchObject({
      movement: 'ALLOWED',
      funding: 'NEW_OR_WORSENED_GAPS',
      selectionEligibility: 'BLOCKED',
      snapshotVersion: 2,
    });
    expect(result.postTransfer?.accounts[0]).toMatchObject({
      committedCents: 1_000_000,
      settledBalanceCents: 800_000,
      obligationShortfallCents: 200_000,
      reserveDeficiencyCents: 0,
      fundingGapCents: 200_000,
    });
    expect(result.postTransfer?.totalCommittedCents).toBe(2_300_000);
    expect(result.findings).toContainEqual({ code: 'NEW_FUNDING_GAP', subjectId: 'A' });
    // Evaluates an explicitly supplied plan; no alternative generation.
    const split = evaluate(s, {
      transfers: [must(transfer(200_000).transfers[0]), must(transfer(200_000, 'C').transfers[0])],
    });
    expect(split.selectionEligibility).toBe('ELIGIBLE');
    expect(split.postTransfer?.accounts.map((a) => a.settledBalanceCents)).toEqual([
      1_000_000, 700_000, 600_000,
    ]);
    expect(split.postTransfer?.totalFundingGapCents).toBe(0);
  });

  test('soft reserve is additional to obligations and hard reserve, but is not a hard prohibition', () => {
    const s = mainSnapshot();
    Object.assign(must(s.policy.reserves[0]), {
      hardReserveCents: 100_000,
      softReserveCents: 100_000,
    });
    expect(funding(s).funding.accounts[0]).toMatchObject({
      requiredCents: 900_000,
      rawSurplusCents: 300_000,
      preferredCapacityCents: 200_000,
      preferredTransferableCapacityCents: 200_000,
      eligibleDestinationAccountIds: ['B'],
    });
    const result = evaluate(s, transfer(300_000));
    expect(result.selectionEligibility).toBe('REQUIRES_GAP_ACKNOWLEDGEMENT');
    expect(result.postTransfer?.accounts[0]).toMatchObject({
      settledBalanceCents: 900_000,
      fundingGapCents: 0,
      preferredCapacityCents: 0,
    });
  });

  test('reserve-only deficiency is distinct from an unpaid obligation', () => {
    const s = mainSnapshot();
    must(s.accounts[0]).settledBalanceCents = 1_000_000;
    must(s.policy.reserves[0]).hardReserveCents = 300_000;
    expect(funding(s).funding.accounts[0]).toMatchObject({
      committedCents: 800_000,
      requiredCents: 1_100_000,
      fundingGapCents: 100_000,
      obligationShortfallCents: 0,
      reserveDeficiencyCents: 100_000,
    });
    const result = evaluate(s, transfer(1));
    expect(result).toMatchObject({
      movement: 'ALLOWED',
      funding: 'NEW_OR_WORSENED_GAPS',
      selectionEligibility: 'BLOCKED',
    });
    expect(result.postTransfer?.accounts[0]?.obligationShortfallCents).toBe(0);
  });

  test('creating a residual reserve deficiency blocks selection even above the absolute balance floor', () => {
    const s = mainSnapshot();
    must(s.policy.reserves[0]).hardReserveCents = 100_000;
    const result = evaluate(s);
    expect(result).toMatchObject({ movement: 'ALLOWED', selectionEligibility: 'BLOCKED' });
    expect(result.postTransfer?.accounts[0]).toMatchObject({
      obligationShortfallCents: 0,
      reserveDeficiencyCents: 100_000,
    });
  });

  test('preserves unrelated existing gaps rather than netting across the portfolio', () => {
    const s = mainSnapshot();
    must(s.obligations[2]).outstandingAmountCents = 900_000;
    const result = evaluate(s);
    expect(result).toMatchObject({
      funding: 'EXISTING_GAPS',
      selectionEligibility: 'REQUIRES_GAP_ACKNOWLEDGEMENT',
    });
    expect(result.baseline.totalFundingGapCents).toBe(500_000);
    expect(result.postTransfer?.totalFundingGapCents).toBe(100_000);
    expect(result.findings).toContainEqual({ code: 'RESIDUAL_FUNDING_GAP', subjectId: 'C' });
  });

  test('worsening a pre-existing obligation gap is blocked', () => {
    const s = mainSnapshot();
    must(s.obligations[0]).outstandingAmountCents = 1_300_000;
    const result = evaluate(s, transfer(100_000));
    expect(result.gapChanges).toContainEqual({
      accountId: 'A',
      beforeCents: 100_000,
      afterCents: 200_000,
      change: 'WORSENED',
    });
    expect(result.selectionEligibility).toBe('BLOCKED');
  });

  test.each(['EXPECTED', 'RECEIVED', 'CANCELLED'] as const)(
    'receipt %s never increases settled capacity',
    (status) => {
      const s = mainSnapshot();
      const withoutReceipts = evaluate({ ...s, expectedReceipts: [], dependencies: [] });
      Object.assign(must(s.expectedReceipts[0]), { status, amountCents: Number.MAX_SAFE_INTEGER });
      expect(evaluate(s)).toEqual(withoutReceipts);
    },
  );
});

describe('prohibited and invalid transfers', () => {
  test.each(['missing', 'denied', 'accountRestricted'] as const)(
    'fails closed for %s permission',
    (restriction) => {
      const s = mainSnapshot();
      const codes = {
        missing: 'TRANSFER_PERMISSION_MISSING',
        denied: 'TRANSFER_PERMISSION_DENIED',
        accountRestricted: 'OUTGOING_TRANSFERS_RESTRICTED',
      };
      if (restriction === 'missing') s.policy.transferPermissions = [];
      if (restriction === 'denied') must(s.policy.transferPermissions[0]).allowed = false;
      if (restriction === 'accountRestricted') must(s.accounts[0]).outgoingTransfersAllowed = false;
      expect(funding(s).funding.accounts[0]).toMatchObject({
        rawSurplusCents: 400_000,
        transferableSurplusCents: 0,
        preferredTransferableCapacityCents: 0,
      });
      const result = evaluate(s);
      expect(result).toMatchObject({
        movement: 'PROHIBITED',
        postTransfer: null,
        selectionEligibility: 'BLOCKED',
      });
      expect(result.findings).toContainEqual(
        expect.objectContaining({ code: codes[restriction], subjectId: 'A' }),
      );
    },
  );

  test('permissions are directed; reverse is not implicitly permitted', () => {
    expect(evaluate(mainSnapshot(), transfer(1, 'B', 'A')).findings).toContainEqual({
      code: 'TRANSFER_PERMISSION_MISSING',
      subjectId: 'B',
      relatedId: 'A',
    });
  });

  test('cannot cross an absolute hard-reserve balance floor', () => {
    const s = mainSnapshot();
    must(s.policy.reserves[0]).hardReserveCents = 900_000;
    const result = evaluate(s);
    expect(result).toMatchObject({ movement: 'PROHIBITED', postTransfer: null });
    expect(result.findings).toContainEqual({ code: 'HARD_RESERVE_BREACH', subjectId: 'A' });
  });

  test('combined individually affordable outgoing transfers cannot overspend the original balance', () => {
    const s = mainSnapshot();
    const result = evaluate(s, {
      transfers: [must(transfer(700_000).transfers[0]), must(transfer(700_000).transfers[0])],
    });
    expect(result).toMatchObject({
      movement: 'PROHIBITED',
      postTransfer: null,
      selectionEligibility: 'BLOCKED',
    });
    expect(result.findings).toContainEqual({ code: 'INSUFFICIENT_SETTLED_CASH', subjectId: 'A' });
  });

  test('valid repeated pair transfers are aggregated, not overwritten', () => {
    const result = evaluate(mainSnapshot(), {
      transfers: [must(transfer(200_000).transfers[0]), must(transfer(200_000).transfers[0])],
    });
    expect(result.postTransfer?.accounts[0]?.settledBalanceCents).toBe(800_000);
    expect(result.postTransfer?.accounts[1]?.settledBalanceCents).toBe(700_000);
  });

  test.each([
    [700_000, 0, 'INSUFFICIENT_SETTLED_CASH'],
    [400_000, 500_000, 'HARD_RESERVE_BREACH'],
  ] as const)(
    'combines outgoing transfers to different destinations: %i with reserve %i',
    (amount, reserve, code) => {
      const s = mainSnapshot();
      must(s.policy.reserves[0]).hardReserveCents = reserve;
      s.policy.transferPermissions.push({
        sourceAccountId: 'A',
        destinationAccountId: 'C',
        allowed: true,
      });
      const result = evaluate(s, {
        transfers: [
          must(transfer(amount).transfers[0]),
          must(transfer(amount, 'A', 'C').transfers[0]),
        ],
      });
      expect(result).toMatchObject({
        movement: 'PROHIBITED',
        postTransfer: null,
        selectionEligibility: 'BLOCKED',
      });
      expect(result.findings).toContainEqual({ code, subjectId: 'A' });
    },
  );

  test('conserves cash exactly at the maximum safe portfolio balance', () => {
    const s = mainSnapshot();
    s.obligations = [];
    s.dependencies = [];
    s.accounts.forEach((account) => {
      account.settledBalanceCents = account.id === 'A' ? Number.MAX_SAFE_INTEGER : 0;
    });
    const result = evaluate(s, transfer(Number.MAX_SAFE_INTEGER));
    expect(result.selectionEligibility).toBe('ELIGIBLE');
    expect(result.postTransfer?.totalSettledCents).toBe(Number.MAX_SAFE_INTEGER);
    expect(result.postTransfer?.accounts.map((a) => a.settledBalanceCents)).toEqual([
      0,
      Number.MAX_SAFE_INTEGER,
      0,
    ]);
  });

  test.each([false, true])(
    'chains are prohibited even when intermediate cash is sufficient (%s)',
    (ampleCash) => {
      const s = mainSnapshot();
      s.policy.transferPermissions.push({
        sourceAccountId: 'B',
        destinationAccountId: 'C',
        allowed: true,
      });
      must(s.accounts[1]).settledBalanceCents = ampleCash ? 900_000 : 0;
      const result = evaluate(s, {
        transfers: [must(transfer().transfers[0]), must(transfer(400_000, 'B', 'C').transfers[0])],
      });
      expect(result).toMatchObject({ movement: 'PROHIBITED', postTransfer: null });
      expect(result.findings).toContainEqual({ code: 'CHAINED_TRANSFERS', subjectId: 'B' });
      if (!ampleCash)
        expect(result.findings).toContainEqual({
          code: 'INSUFFICIENT_SETTLED_CASH',
          subjectId: 'B',
        });
    },
  );

  test('round-trip transfers cannot evade restrictions by netting to zero', () => {
    const s = mainSnapshot();
    s.policy.transferPermissions.push({
      sourceAccountId: 'B',
      destinationAccountId: 'A',
      allowed: true,
    });
    const result = evaluate(s, {
      transfers: [must(transfer(1).transfers[0]), must(transfer(1, 'B', 'A').transfers[0])],
    });
    expect(result.findings.filter((item) => item.code === 'CHAINED_TRANSFERS')).toHaveLength(2);
    expect(result.postTransfer).toBeNull();
  });

  test.each([
    [transfer(0), 'INVALID_TRANSFER_AMOUNT'],
    [transfer(-1), 'INVALID_MONEY'],
    [transfer(1.5), 'INVALID_MONEY'],
    [transfer(NaN), 'INVALID_MONEY'],
    [transfer(Number.MAX_SAFE_INTEGER + 1), 'INVALID_MONEY'],
    [transfer(1, 'A', 'A'), 'SAME_ACCOUNT_TRANSFER'],
    [transfer(1, 'missing'), 'UNKNOWN_REFERENCE'],
    [transfer(1, ' A'), 'INVALID_ID'],
    [{ transfers: [] }, 'EMPTY_PLAN'],
    [null, 'INVALID_SHAPE'],
    [{ transfers: [null] }, 'INVALID_SHAPE'],
  ] satisfies [unknown, ReasonCode][])(
    'invalid proposal %# returns structured failure',
    (proposal, code) => {
      expect(evaluateTransfers(mainSnapshot(), proposal)).toMatchObject({
        valid: false,
        selectionEligibility: 'BLOCKED',
        issues: [{ code }],
      });
    },
  );

  test('checks transfer aggregate overflow before any hypothetical balances', () => {
    const proposal = {
      transfers: [
        must(transfer(Number.MAX_SAFE_INTEGER).transfers[0]),
        must(transfer(1).transfers[0]),
      ],
    };
    expect(evaluateTransfers(mainSnapshot(), proposal)).toMatchObject({
      valid: false,
      issues: [{ code: 'MONEY_OVERFLOW' }],
    });
  });

  test('invalid snapshot also prevents simulation', () => {
    expect(evaluateTransfers({}, transfer())).toMatchObject({
      valid: false,
      selectionEligibility: 'BLOCKED',
    });
  });

  test('rejects total plan overflow even with separate source and destination aggregates', () => {
    const s = mainSnapshot();
    s.policy.transferPermissions.push({
      sourceAccountId: 'B',
      destinationAccountId: 'C',
      allowed: true,
    });
    expect(
      evaluateTransfers(s, {
        transfers: [
          must(transfer(Number.MAX_SAFE_INTEGER).transfers[0]),
          must(transfer(1, 'B', 'C').transfers[0]),
        ],
      }),
    ).toMatchObject({ valid: false, issues: [{ code: 'MONEY_OVERFLOW' }] });
  });
});

describe('uncertainty, evidence and purity', () => {
  test.each([
    ['PENDING_REVIEW', true, 'BLOCKED'],
    ['PENDING_REVIEW', false, 'ELIGIBLE'],
    ['CONFIRMED', true, 'ELIGIBLE'],
    ['DISMISSED', true, 'ELIGIBLE'],
  ] as const)('evidence %s material %s => %s', (status, material, selectionEligibility) => {
    const s = mainSnapshot();
    const evidence: EvidenceRisk = {
      id: 'evidence-1',
      businessId: s.businessId,
      matchedObligationId: 'bill-a',
      status,
      material,
    };
    s.evidence = [evidence];
    const result = evaluate(s);
    expect(result).toMatchObject({ movement: 'ALLOWED', selectionEligibility });
    expect(result.postTransfer?.totalCommittedCents).toBe(2_100_000);
    expect(result.evidence).toBe(
      material && status === 'PENDING_REVIEW' ? 'UNRESOLVED_MATERIAL_EVIDENCE' : 'CLEAR',
    );
  });

  test('unmatched material evidence still blocks selection globally', () => {
    const s = mainSnapshot();
    s.evidence = [
      {
        id: 'unmatched',
        businessId: s.businessId,
        matchedObligationId: null,
        status: 'PENDING_REVIEW',
        material: true,
      },
    ];
    expect(evaluate(s).selectionEligibility).toBe('BLOCKED');
  });

  test('retains evidence and funding findings together, not an overriding single verdict', () => {
    const s = mainSnapshot();
    must(s.obligations[0]).outstandingAmountCents = 1_000_000;
    s.evidence = [
      {
        id: 'unmatched',
        businessId: s.businessId,
        matchedObligationId: null,
        status: 'PENDING_REVIEW',
        material: true,
      },
    ];
    expect(evaluate(s)).toMatchObject({
      movement: 'ALLOWED',
      funding: 'NEW_OR_WORSENED_GAPS',
      evidence: 'UNRESOLVED_MATERIAL_EVIDENCE',
      selectionEligibility: 'BLOCKED',
    });
  });

  test('does not mutate frozen inputs and returns detached normalized snapshots', () => {
    const s = deepFreeze(mainSnapshot());
    const proposal = deepFreeze(transfer());
    const before = JSON.stringify([s, proposal]);
    evaluate(s, proposal);
    const normalized = funding(s).snapshot;
    expect(JSON.stringify([s, proposal])).toBe(before);
    expect(normalized).not.toBe(s);
    expect(normalized.accounts[0]).not.toBe(s.accounts[0]);
  });

  test('findings remain deterministic when material evidence and undated bills are reordered', () => {
    const s = mainSnapshot();
    s.obligations.forEach((bill) => {
      bill.dueDate = null;
    });
    s.evidence = ['evidence-z', 'evidence-a'].map((id) => ({
      id,
      businessId: s.businessId,
      matchedObligationId: null,
      material: true,
      status: 'PENDING_REVIEW',
    }));
    const original = evaluate(s);
    s.obligations.reverse();
    s.evidence.reverse();
    expect(evaluate(s)).toEqual(original);
    expect(original.selectionEligibility).toBe('BLOCKED');
    expect(
      original.findings.filter((finding) => finding.code === 'UNKNOWN_OBLIGATION_DUE_DATE'),
    ).toHaveLength(3);
    expect(
      original.findings.filter((finding) => finding.code === 'UNRESOLVED_MATERIAL_EVIDENCE'),
    ).toHaveLength(2);
  });

  test('rejects evidence referencing an unknown obligation', () => {
    const s = mainSnapshot();
    s.evidence = [
      {
        id: 'evidence-1',
        businessId: s.businessId,
        matchedObligationId: 'missing',
        status: 'PENDING_REVIEW',
        material: true,
      },
    ];
    expect(evaluateTransfers(s, transfer())).toMatchObject({
      valid: false,
      issues: [{ code: 'UNKNOWN_REFERENCE' }],
      selectionEligibility: 'BLOCKED',
    });
  });
});
