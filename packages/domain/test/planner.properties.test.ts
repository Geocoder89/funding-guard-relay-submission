import { expect, test } from 'vitest';
import fc from 'fast-check';
import { evaluateTransfers, generateFundingAlternatives } from '../src/index.js';
import { deepFreeze, must } from './helpers.js';
import { portfolio } from './planner.helpers.js';

const row = fc.record({
  balance: fc.integer({ min: 0, max: 1_000_000 }),
  bill: fc.integer({ min: 0, max: 1_000_000 }),
  hard: fc.integer({ min: 0, max: 200_000 }),
  soft: fc.integer({ min: 0, max: 300_000 }),
  outgoing: fc.boolean(),
  permission: fc.constantFrom('ALLOW', 'DENY', 'MISSING'),
  status: fc.constantFrom('OPEN', 'OPEN', 'PAID', 'CANCELLED'),
  dueDate: fc.constantFrom(null, '2026-11-01', '2026-12-25', '2026-12-26'),
});
const nonnegative = (value: bigint) => (value > 0n ? value : 0n);
const min = (a: bigint, b: bigint) => (a < b ? a : b);

test('property: varied portfolios attain the independent BigInt maximum while preserving all safety gates', () => {
  fc.assert(
    fc.property(fc.array(row, { minLength: 1, maxLength: 12 }), (rows) => {
      const s = portfolio(rows);
      s.obligations.forEach((bill, i) => {
        bill.status = must(rows[i]).status;
        bill.dueDate = must(rows[i]).dueDate;
      });
      const request = { destinationAccountId: 'account-0' };
      // Oracle works from generated scalars, never from M1 funding output or planner capacities.
      const positions = rows.map((r, i) => {
        const committed =
          r.status === 'OPEN' && (r.dueDate === null || r.dueDate <= s.horizonEnd)
            ? BigInt(r.bill)
            : 0n;
        const required = committed + BigInt(r.hard);
        const balance = BigInt(r.balance);
        const raw = nonnegative(balance - required);
        const eligible = i !== 0 && r.permission === 'ALLOW' && r.outgoing;
        return {
          id: `account-${i}`,
          gap: nonnegative(required - balance),
          raw,
          capacity: eligible ? raw : 0n,
          preferred: eligible ? nonnegative(raw - BigInt(r.soft)) : 0n,
        };
      });
      const target = must(positions[0]).gap;
      const capacity = positions.reduce((sum, p) => sum + p.capacity, 0n);
      const preferred = positions.reduce((sum, p) => sum + p.preferred, 0n);
      const maximum = min(target, capacity);
      const original = JSON.stringify([s, request]);
      const result = generateFundingAlternatives(deepFreeze(s), deepFreeze(request));
      if (!result.valid) throw new Error(JSON.stringify(result.issues));
      expect(result.targetGapCents).toBe(Number(target));
      expect(result.maximumFundableCents).toBe(Number(maximum));
      expect(result.fundedAmountCents).toBe(Number(maximum));
      expect(result.residualTargetGapCents).toBe(Number(target - maximum));
      expect(result.rejectedCandidates).toEqual([]);
      expect(result.coverage).toBe(
        target === 0n
          ? 'NO_FUNDING_NEEDED'
          : maximum === 0n
            ? 'NO_PLAN_FOUND'
            : target === maximum
              ? 'FULL_PLAN'
              : 'PARTIAL_PLAN',
      );
      expect(result.candidates.length).toBeLessThanOrEqual(2);
      expect(result.candidates.length > 0).toBe(maximum > 0n);
      expect(new Set(result.candidates.map((c) => JSON.stringify(c.transfers))).size).toBe(
        result.candidates.length,
      );
      expect(result.donors.map((d) => d.accountId)).toEqual(
        positions
          .slice(1)
          .map((p) => p.id)
          .sort(),
      );
      for (const donor of result.donors) {
        const oracle = must(positions.find((p) => p.id === donor.accountId));
        expect(donor.permittedCapacityCents).toBe(Number(oracle.capacity));
        expect(donor.permittedPreferredCapacityCents).toBe(Number(oracle.preferred));
      }
      for (const candidate of result.candidates) {
        expect(candidate.fundedAmountCents).toBe(Number(maximum));
        expect(candidate.residualTargetGapCents).toBe(Number(target - maximum));
        expect(candidate.incrementalSoftReserveConsumptionCents).toBe(
          Number(nonnegative(maximum - preferred)),
        );
        expect(candidate.transfers.map((t) => t.sourceAccountId)).toEqual(
          candidate.transfers.map((t) => t.sourceAccountId).sort(),
        );
        expect(new Set(candidate.transfers.map((t) => t.sourceAccountId)).size).toBe(
          candidate.transfers.length,
        );
        let total = 0n;
        let consumed = 0n;
        for (const transfer of candidate.transfers) {
          const position = must(positions.find((p) => p.id === transfer.sourceAccountId));
          const amount = BigInt(transfer.amountCents);
          expect(amount > 0n && amount <= position.capacity).toBe(true);
          expect(transfer.destinationAccountId).toBe('account-0');
          expect(transfer.sourceAccountId).not.toBe('account-0');
          total += amount;
          const index = positions.indexOf(position);
          const soft = BigInt(must(rows[index]).soft);
          const increment = min(soft, position.raw) - min(soft, position.raw - amount);
          consumed += increment;
          expect(
            candidate.softReserveConsumption.find((item) => item.accountId === position.id)
              ?.consumedCents,
          ).toBe(Number(increment));
        }
        expect(total).toBe(maximum);
        expect(candidate.incrementalSoftReserveConsumptionCents).toBe(Number(consumed));
        const evaluation = candidate.evaluation;
        expect(evaluation).toEqual(evaluateTransfers(s, { transfers: candidate.transfers }));
        expect(evaluation.movement).toBe('ALLOWED');
        expect(
          evaluation.gapChanges.every((change) => change.afterCents <= change.beforeCents),
        ).toBe(true);
        expect(evaluation.postTransfer?.totalSettledCents).toBe(
          Number(rows.reduce((sum, r) => sum + BigInt(r.balance), 0n)),
        );
        expect(
          evaluation.postTransfer?.accounts.find((a) => a.accountId === 'account-0')
            ?.fundingGapCents,
        ).toBe(Number(target - maximum));
        expect(evaluation.postTransfer?.accounts.every((a) => a.settledBalanceCents >= 0)).toBe(
          true,
        );
        if (rows.some((r) => r.status === 'OPEN' && r.dueDate === null))
          expect(evaluation.selectionEligibility).toBe('BLOCKED');
        else if (evaluation.postTransfer!.totalFundingGapCents > 0)
          expect(evaluation.selectionEligibility).toBe('REQUIRES_GAP_ACKNOWLEDGEMENT');
        else expect(evaluation.selectionEligibility).toBe('ELIGIBLE');
      }
      // Both algorithms attain the same maximum and minimum incremental buffer use;
      // transfer count is therefore the first possible ranking difference here.
      if (result.candidates.length === 2)
        expect(must(result.candidates[0]).transfers.length).toBeLessThanOrEqual(
          must(result.candidates[1]).transfers.length,
        );
      const permuted = structuredClone(s);
      permuted.accounts.reverse();
      permuted.obligations.reverse();
      permuted.projects.reverse();
      permuted.policy.reserves.reverse();
      permuted.policy.transferPermissions.reverse();
      expect(generateFundingAlternatives(permuted, request)).toEqual(result);
      expect(generateFundingAlternatives(s, request)).toEqual(result);
      expect(JSON.stringify([s, request])).toBe(original);
    }),
    { numRuns: 1_000, seed: 2301 },
  );
});

test('property: exact full-range safe-cent funding does not round or overallocate', () => {
  fc.assert(
    fc.property(
      fc.bigInt({ min: 0n, max: BigInt(Number.MAX_SAFE_INTEGER) }),
      fc.bigInt({ min: 0n, max: BigInt(Number.MAX_SAFE_INTEGER) }),
      (cash, target) => {
        const first = cash / 2n;
        const s = portfolio([
          { balance: 0, bill: Number(target) },
          { balance: Number(first), bill: 0 },
          { balance: Number(cash - first), bill: 0 },
        ]);
        const result = generateFundingAlternatives(s, { destinationAccountId: 'account-0' });
        if (!result.valid) throw new Error(JSON.stringify(result.issues));
        expect(BigInt(result.fundedAmountCents)).toBe(min(cash, target));
        expect(BigInt(result.residualTargetGapCents)).toBe(target - min(cash, target));
        for (const candidate of result.candidates)
          expect(BigInt(candidate.evaluation.postTransfer!.totalSettledCents)).toBe(cash);
      },
    ),
    { numRuns: 500, seed: 2302 },
  );
});
