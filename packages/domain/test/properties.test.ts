import { expect, test } from 'vitest';
import fc from 'fast-check';
import { evaluateTransfers } from '../src/index.js';
import { deepFreeze, evaluate, funding, mainSnapshot, must, transfer } from './helpers.js';

const cents = fc.integer({ min: 0, max: 5_000_000 });
const portfolio = fc
  .tuple(
    fc.tuple(cents, cents, cents),
    fc.tuple(cents, cents, cents),
    fc.tuple(cents, cents, cents),
    fc.tuple(cents, cents, cents),
  )
  .map(([balances, bills, hard, soft]) => {
    const s = mainSnapshot();
    s.accounts.forEach((account, i) => {
      account.settledBalanceCents = must(balances[i]);
    });
    s.obligations.forEach((bill, i) => {
      bill.outstandingAmountCents = must(bills[i]);
    });
    s.policy.reserves.forEach((reserve, i) => {
      reserve.hardReserveCents = must(hard[i]);
      reserve.softReserveCents = must(soft[i]);
    });
    return s;
  });

test('property: funding formulas and reserve decomposition match an independent BigInt oracle', () => {
  fc.assert(
    fc.property(portfolio, (s) => {
      const result = funding(s).funding;
      for (let i = 0; i < s.accounts.length; i++) {
        const balance = BigInt(must(s.accounts[i]).settledBalanceCents);
        const bill = BigInt(must(s.obligations[i]).outstandingAmountCents);
        const reserve = must(s.policy.reserves[i]);
        const required = bill + BigInt(reserve.hardReserveCents);
        const gap = required > balance ? required - balance : 0n;
        const shortfall = bill > balance ? bill - balance : 0n;
        const surplus = balance > required ? balance - required : 0n;
        const preferred =
          surplus > BigInt(reserve.softReserveCents)
            ? surplus - BigInt(reserve.softReserveCents)
            : 0n;
        expect(result.accounts[i]).toMatchObject({
          requiredCents: Number(required),
          fundingGapCents: Number(gap),
          obligationShortfallCents: Number(shortfall),
          reserveDeficiencyCents: Number(gap - shortfall),
          rawSurplusCents: Number(surplus),
          preferredCapacityCents: Number(preferred),
        });
      }
    }),
    { numRuns: 500, seed: 1201 },
  );
});

test('property: diagnostics conserve cash, never return negative balances, and block worsened gaps', () => {
  fc.assert(
    fc.property(portfolio, fc.integer({ min: 1, max: 8_000_000 }), (s, amount) => {
      const result = evaluate(s, transfer(amount));
      if (result.movement === 'PROHIBITED') {
        expect(result.postTransfer).toBeNull();
        expect(result.selectionEligibility).toBe('BLOCKED');
        return;
      }
      const after = must(result.postTransfer ?? undefined);
      expect(after.totalSettledCents).toBe(result.baseline.totalSettledCents);
      expect(
        after.accounts.every(
          (account) =>
            Number.isSafeInteger(account.settledBalanceCents) && account.settledBalanceCents >= 0,
        ),
      ).toBe(true);
      expect(after.accounts[0]?.settledBalanceCents).toBe(
        must(s.accounts[0]).settledBalanceCents - amount,
      );
      expect(after.accounts[1]?.settledBalanceCents).toBe(
        must(s.accounts[1]).settledBalanceCents + amount,
      );
      if (result.gapChanges.some((gap) => gap.afterCents > gap.beforeCents))
        expect(result.selectionEligibility).toBe('BLOCKED');
      if (result.selectionEligibility !== 'BLOCKED')
        expect(result.gapChanges.every((gap) => gap.afterCents <= gap.beforeCents)).toBe(true);
    }),
    { numRuns: 500, seed: 1202 },
  );
});

test('property: direct donor amounts within raw surplus preserve every account funding gap', () => {
  fc.assert(
    fc.property(portfolio, (s) => {
      const capacity = must(funding(s).funding.accounts[0]).rawSurplusCents;
      if (capacity === 0) return;
      const result = evaluate(s, transfer(capacity));
      expect(result.movement).toBe('ALLOWED');
      expect(result.selectionEligibility).not.toBe('BLOCKED');
      expect(result.gapChanges.every((gap) => gap.afterCents <= gap.beforeCents)).toBe(true);
    }),
    { numRuns: 500, seed: 1203 },
  );
});

test('property: results are deterministic and independent of input array and transfer ordering', () => {
  fc.assert(
    fc.property(portfolio, fc.integer({ min: 1, max: 1_000_000 }), (s, amount) => {
      const plan = {
        transfers: [must(transfer(amount).transfers[0]), must(transfer(amount, 'C').transfers[0])],
      };
      const permuted = structuredClone(s);
      permuted.accounts.reverse();
      permuted.obligations.reverse();
      permuted.projects.reverse();
      permuted.expectedReceipts.reverse();
      permuted.evidence.reverse();
      permuted.policy.reserves.reverse();
      permuted.policy.transferPermissions.reverse();
      const before = JSON.stringify([s, plan]);
      deepFreeze(s);
      deepFreeze(plan);
      const result = evaluateTransfers(s, plan);
      expect(evaluateTransfers(s, plan)).toEqual(result);
      expect(evaluateTransfers(permuted, { transfers: [...plan.transfers].reverse() })).toEqual(
        result,
      );
      expect(JSON.stringify([s, plan])).toBe(before);
    }),
    { numRuns: 500, seed: 1204 },
  );
});

test('property: receipt values cannot change current funding, even near the safe maximum', () => {
  fc.assert(
    fc.property(fc.integer({ min: 0, max: Number.MAX_SAFE_INTEGER }), (amount) => {
      const s = mainSnapshot();
      const baseline = funding(s).funding;
      must(s.expectedReceipts[0]).amountCents = amount;
      expect(funding(s).funding).toEqual(baseline);
    }),
    { numRuns: 500, seed: 1205 },
  );
});
