import type { EvaluationRequest } from '@funding-guard/contracts';
import { usd } from '../portfolio/format';
export interface TransferRow {
  sourceAccountId: string;
  destinationAccountId: string;
  amount: string;
}
/** Absence uses portfolio context; a saved null explicitly requests no alternative search. */
export function initialProposal(
  request: EvaluationRequest | undefined,
  destination: string,
): { rows: TransferRow[]; destination: string } {
  return {
    rows:
      request === undefined
        ? [{ sourceAccountId: '', destinationAccountId: '', amount: '' }]
        : request.transfers.map((t) => ({
            sourceAccountId: t.sourceAccountId,
            destinationAccountId: t.destinationAccountId,
            amount: usd(t.amountCents).replaceAll(',', '').slice(1),
          })),
    destination:
      request === undefined ? destination : (request.alternativeDestinationAccountId ?? ''),
  };
}
export function parseUsd(value: string): number {
  if (!/^(0|[1-9]\d*)(\.\d{1,2})?$/.test(value) || value.length > 20)
    throw new Error(
      'Enter a positive USD amount with at most two decimal places, without commas or exponent notation.',
    );
  const [whole = '', fraction = ''] = value.split('.');
  const cents = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
  if (cents <= 0n || cents > BigInt(Number.MAX_SAFE_INTEGER))
    throw new Error('Amount must be positive and within the safe integer-cent limit.');
  return Number(cents);
}
export function proposal(
  rows: TransferRow[],
  destination: string,
  accountIds: string[],
): EvaluationRequest {
  if (rows.length > 50) throw new Error('At most 50 transfer rows are allowed.');
  if (!rows.length && !destination)
    throw new Error('Add a transfer or choose an alternatives destination.');
  if (destination && !accountIds.includes(destination))
    throw new Error('Choose an existing alternative destination.');
  return {
    transfers: rows.map((row) => {
      if (
        !accountIds.includes(row.sourceAccountId) ||
        !accountIds.includes(row.destinationAccountId)
      )
        throw new Error('Choose a source and destination for every row.');
      return {
        sourceAccountId: row.sourceAccountId,
        destinationAccountId: row.destinationAccountId,
        amountCents: parseUsd(row.amount),
      };
    }),
    alternativeDestinationAccountId: destination || null,
  };
}
