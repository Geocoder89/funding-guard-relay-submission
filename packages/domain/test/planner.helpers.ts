import { generateFundingAlternatives } from '../src/index.js';
import { mainSnapshot, must } from './helpers.js';

export function plan(snapshot: unknown, destinationAccountId = 'B') {
  const result = generateFundingAlternatives(snapshot, { destinationAccountId });
  if (!result.valid) throw new Error(JSON.stringify(result.issues));
  return result;
}

export function revised() {
  const s = mainSnapshot();
  must(s.obligations[0]).outstandingAmountCents = 1_000_000;
  s.version = 2;
  return s;
}

export function restricted() {
  const s = mainSnapshot();
  [2_000_000, 400_000, 1_400_000].forEach((amount, i) => {
    must(s.accounts[i]).settledBalanceCents = amount;
  });
  [1_800_000, 1_000_000, 900_000].forEach((amount, i) => {
    must(s.obligations[i]).outstandingAmountCents = amount;
  });
  s.policy.transferPermissions = [
    { sourceAccountId: 'A', destinationAccountId: 'B', allowed: true },
  ];
  return s;
}

export interface Row {
  balance: number;
  bill: number;
  hard?: number;
  soft?: number;
  outgoing?: boolean;
  permission?: 'ALLOW' | 'DENY' | 'MISSING';
}

/** Independent synthetic portfolios; row 0 is the destination, all other rows are donors. */
export function portfolio(rows: readonly Row[]) {
  const s = mainSnapshot();
  const account = must(s.accounts[0]);
  const bill = must(s.obligations[0]);
  s.accounts = rows.map((row, i) => ({
    ...account,
    id: `account-${i}`,
    settledBalanceCents: row.balance,
    outgoingTransfersAllowed: row.outgoing ?? true,
  }));
  s.obligations = rows.map((row, i) => ({
    ...bill,
    id: `bill-${i}`,
    fundingAccountId: `account-${i}`,
    outstandingAmountCents: row.bill,
  }));
  s.policy.reserves = rows.map((row, i) => ({
    accountId: `account-${i}`,
    hardReserveCents: row.hard ?? 0,
    softReserveCents: row.soft ?? 0,
  }));
  s.policy.transferPermissions = rows.flatMap((row, i) =>
    i === 0 || row.permission === 'MISSING'
      ? []
      : [
          {
            sourceAccountId: `account-${i}`,
            destinationAccountId: 'account-0',
            allowed: row.permission !== 'DENY',
          },
        ],
  );
  s.milestones = [];
  s.dependencies = [];
  s.expectedReceipts = [];
  return s;
}
