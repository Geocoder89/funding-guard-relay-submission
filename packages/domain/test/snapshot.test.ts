import { describe, expect, test } from 'vitest';
import { evaluateSnapshot, evaluateTransfers, isCalendarDate } from '../src/index.js';
import type { ReasonCode } from '../src/index.js';
import { funding, mainSnapshot, must, transfer } from './helpers.js';

describe('dates and obligation scope', () => {
  test.each(['2026-11-26', '2026-12-25', '2024-02-29', '2000-02-29', '0001-01-01', '9999-12-31'])(
    'accepts Gregorian date %s',
    (date) => expect(isCalendarDate(date)).toBe(true),
  );
  test.each([
    '2026-02-29',
    '1900-02-29',
    '2026-04-31',
    '2026-00-01',
    '2026-13-01',
    '2026-01-00',
    '0000-01-01',
    '2026-1-01',
    '2026-01-01T00:00:00Z',
    '2026-11-26\n',
    '2026-11-26\r',
    '2026-11-26\u2028',
    '',
    null,
  ])('rejects invalid date %s', (date) => expect(isCalendarDate(date)).toBe(false));

  test.each([
    ['2026-11-01', 'OPEN', 800_000],
    ['2026-11-26', 'OPEN', 800_000],
    ['2026-12-25', 'OPEN', 800_000],
    ['2026-12-26', 'OPEN', 0],
    ['2026-12-01', 'PAID', 0],
    ['2026-12-01', 'CANCELLED', 0],
  ] as const)('scope %s %s => %i', (dueDate, status, expected) => {
    const snapshot = mainSnapshot();
    Object.assign(must(snapshot.obligations[0]), { dueDate, status });
    const account = must(funding(snapshot).funding.accounts[0]);
    expect(account.committedCents).toBe(expected);
    expect(account.outsideHorizonObligationIds).toEqual(
      dueDate > snapshot.horizonEnd && status === 'OPEN' ? ['bill-a'] : [],
    );
  });

  test('unknown open date is conservatively reserved, separately surfaced, and blocks selection', () => {
    const snapshot = mainSnapshot();
    must(snapshot.obligations[0]).dueDate = null;
    const result = funding(snapshot);
    expect(result.funding.accounts[0]).toMatchObject({
      committedCents: 800_000,
      datedObligationsCents: 0,
      undatedObligationsCents: 800_000,
      undatedObligationIds: ['bill-a'],
    });
    expect(result.uncertainties).toContainEqual({
      code: 'UNKNOWN_OBLIGATION_DUE_DATE',
      subjectId: 'bill-a',
    });
    expect(evaluateTransfers(snapshot, transfer())).toMatchObject({
      valid: true,
      movement: 'ALLOWED',
      selectionEligibility: 'BLOCKED',
    });
    must(snapshot.obligations[0]).status = 'PAID';
    expect(funding(snapshot).uncertainties).toEqual([]);
  });

  test('requires exactly 30 inclusive days, without hardcoding the demo month', () => {
    const snapshot = mainSnapshot();
    for (const [asOf, horizonEnd] of [
      ['2024-02-01', '2024-03-01'],
      ['2026-12-15', '2027-01-13'],
    ]) {
      snapshot.asOf = must(asOf);
      snapshot.horizonEnd = must(horizonEnd);
      snapshot.accounts.forEach((account) => {
        account.asOf = snapshot.asOf;
      });
      expect(evaluateSnapshot(snapshot).valid).toBe(true);
    }
    snapshot.horizonEnd = '2027-01-14';
    expect(evaluateSnapshot(snapshot)).toMatchObject({
      valid: false,
      issues: [{ code: 'INVALID_HORIZON' }],
    });
  });
});

describe('snapshot integrity', () => {
  const invalidCases: [
    string,
    (snapshot: ReturnType<typeof mainSnapshot>) => unknown,
    ReasonCode,
  ][] = [
    [
      'duplicate account',
      (s) => {
        s.accounts.push(must(s.accounts[0]));
        return s;
      },
      'DUPLICATE_ID',
    ],
    [
      'duplicate obligation',
      (s) => {
        s.obligations.push(must(s.obligations[0]));
        return s;
      },
      'DUPLICATE_ID',
    ],
    [
      'cross-type duplicate ID',
      (s) => {
        must(s.obligations[0]).id = 'A';
        return s;
      },
      'DUPLICATE_ID',
    ],
    [
      'malformed identifier',
      (s) => {
        must(s.accounts[0]).id = 'bad id';
        return s;
      },
      'INVALID_ID',
    ],
    [
      'unknown account',
      (s) => {
        must(s.obligations[0]).fundingAccountId = 'missing';
        return s;
      },
      'UNKNOWN_REFERENCE',
    ],
    [
      'unknown project',
      (s) => {
        must(s.accounts[0]).projectId = 'missing';
        return s;
      },
      'UNKNOWN_REFERENCE',
    ],
    [
      'other business',
      (s) => {
        must(s.accounts[0]).businessId = 'other';
        return s;
      },
      'BUSINESS_MISMATCH',
    ],
    [
      'other obligation business',
      (s) => {
        must(s.obligations[0]).businessId = 'other';
        return s;
      },
      'BUSINESS_MISMATCH',
    ],
    [
      'other policy business',
      (s) => {
        s.policy.businessId = 'other';
        return s;
      },
      'BUSINESS_MISMATCH',
    ],
    ['non-USD snapshot', (s) => ({ ...s, currency: 'CAD' }), 'UNSUPPORTED_CURRENCY'],
    [
      'non-USD account',
      (s) => ({ ...s, accounts: [{ ...s.accounts[0], currency: 'CAD' }] }),
      'UNSUPPORTED_CURRENCY',
    ],
    [
      'negative balance',
      (s) => {
        must(s.accounts[0]).settledBalanceCents = -1;
        return s;
      },
      'INVALID_MONEY',
    ],
    [
      'unsafe obligation',
      (s) => {
        must(s.obligations[0]).outstandingAmountCents = Number.MAX_SAFE_INTEGER + 1;
        return s;
      },
      'INVALID_MONEY',
    ],
    [
      'invalid obligation date',
      (s) => {
        must(s.obligations[0]).dueDate = '2026-02-30';
        return s;
      },
      'INVALID_DATE',
    ],
    [
      'invalid snapshot date',
      (s) => {
        s.asOf = '2026-11-31';
        return s;
      },
      'INVALID_DATE',
    ],
    [
      'incoherent balance date',
      (s) => {
        must(s.accounts[0]).asOf = '2026-11-25';
        return s;
      },
      'ACCOUNT_DATE_MISMATCH',
    ],
    [
      'invalid version',
      (s) => {
        s.version = 0;
        return s;
      },
      'INVALID_VERSION',
    ],
    [
      'missing reserves',
      (s) => {
        s.policy.reserves.pop();
        return s;
      },
      'MISSING_RESERVE_POLICY',
    ],
    [
      'duplicate reserves',
      (s) => {
        s.policy.reserves.push(must(s.policy.reserves[0]));
        return s;
      },
      'DUPLICATE_RESERVE_POLICY',
    ],
    [
      'negative reserve',
      (s) => {
        must(s.policy.reserves[0]).hardReserveCents = -1;
        return s;
      },
      'INVALID_MONEY',
    ],
    [
      'duplicate permission',
      (s) => {
        s.policy.transferPermissions.push(must(s.policy.transferPermissions[0]));
        return s;
      },
      'DUPLICATE_PERMISSION',
    ],
    [
      'orphan permission',
      (s) => {
        must(s.policy.transferPermissions[0]).destinationAccountId = 'missing';
        return s;
      },
      'UNKNOWN_REFERENCE',
    ],
    [
      'self permission',
      (s) => {
        must(s.policy.transferPermissions[0]).destinationAccountId = 'A';
        return s;
      },
      'INVALID_PERMISSION',
    ],
    [
      'orphan receipt',
      (s) => {
        must(s.expectedReceipts[0]).destinationAccountId = 'missing';
        return s;
      },
      'UNKNOWN_REFERENCE',
    ],
    [
      'invalid receipt date',
      (s) => {
        must(s.expectedReceipts[0]).expectedDate = 'tomorrow';
        return s;
      },
      'INVALID_DATE',
    ],
    [
      'invalid status',
      (s) => ({ ...s, obligations: [{ ...s.obligations[0], status: 'UNKNOWN' }] }),
      'INVALID_STATUS',
    ],
    [
      'nonboolean permission',
      (s) => ({
        ...s,
        policy: {
          ...s.policy,
          transferPermissions: [{ ...s.policy.transferPermissions[0], allowed: 'true' }],
        },
      }),
      'INVALID_SHAPE',
    ],
  ];
  test.each(invalidCases)('rejects %s', (_name, mutate, code) => {
    const result = evaluateSnapshot(mutate(mainSnapshot()));
    expect(result).toMatchObject({
      valid: false,
      selectionEligibility: 'BLOCKED',
      issues: [{ code }],
    });
  });
  test.each([null, undefined, [], {}, { accounts: [null] }])(
    'rejects malformed outer input %#',
    (input) => expect(evaluateSnapshot(input).valid).toBe(false),
  );

  test.each(['balances', 'obligations', 'requirements', 'portfolioRequirements'] as const)(
    'rejects aggregate overflow in %s',
    (target) => {
      const s = mainSnapshot();
      if (target === 'balances') must(s.accounts[0]).settledBalanceCents = Number.MAX_SAFE_INTEGER;
      else if (target === 'obligations')
        must(s.obligations[0]).outstandingAmountCents = Number.MAX_SAFE_INTEGER;
      else if (target === 'requirements')
        must(s.policy.reserves[0]).hardReserveCents = Number.MAX_SAFE_INTEGER;
      else {
        s.obligations = [];
        s.dependencies = [];
        must(s.policy.reserves[0]).hardReserveCents = Number.MAX_SAFE_INTEGER;
        must(s.policy.reserves[1]).hardReserveCents = 1;
      }
      expect(evaluateSnapshot(s)).toMatchObject({
        valid: false,
        issues: [{ code: 'MONEY_OVERFLOW' }],
      });
    },
  );

  test('supports unallocated operating accounts and nonmandatory open obligations', () => {
    const snapshot = mainSnapshot();
    must(snapshot.accounts[0]).projectId = null;
    expect(funding(snapshot).funding.accounts[0]?.committedCents).toBe(800_000);
  });

  test.each(['A\n', 'A\r', 'A\u2028'])('rejects trailing line terminators in IDs %#', (id) => {
    const snapshot = mainSnapshot();
    must(snapshot.accounts[0]).id = id;
    expect(evaluateSnapshot(snapshot)).toMatchObject({
      valid: false,
      issues: [{ code: 'INVALID_ID' }],
    });
  });

  test('rejects sparse entity arrays instead of silently dropping missing entities', () => {
    const snapshot = mainSnapshot();
    snapshot.obligations.length += 1;
    expect(evaluateSnapshot(snapshot)).toMatchObject({
      valid: false,
      issues: [{ code: 'INVALID_SHAPE' }],
    });
  });

  test('rejects overflow across multiple bills funded by the same account', () => {
    const snapshot = mainSnapshot();
    const first = must(snapshot.obligations[0]);
    first.outstandingAmountCents = Number.MAX_SAFE_INTEGER;
    snapshot.obligations = [first, { ...first, id: 'bill-extra', outstandingAmountCents: 1 }];
    expect(evaluateSnapshot(snapshot)).toMatchObject({
      valid: false,
      issues: [{ code: 'MONEY_OVERFLOW' }],
    });
  });
});
