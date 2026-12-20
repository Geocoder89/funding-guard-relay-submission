const integer = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const calendar = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC',
});
export function usd(cents: number): string {
  if (!Number.isSafeInteger(cents)) throw new Error('Invalid cents');
  const value = BigInt(cents);
  const magnitude = value < 0n ? -value : value;
  return `${value < 0n ? '−' : ''}$${integer.format(magnitude / 100n)}.${String(magnitude % 100n).padStart(2, '0')}`;
}
export function dateLabel(date: string | null): string {
  return date === null ? 'Date unknown' : calendar.format(new Date(`${date}T00:00:00Z`));
}
const utcTimestamp = new Intl.DateTimeFormat('en-US', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'UTC',
});
export function timestampLabel(timestamp: string): string {
  return `${utcTimestamp.format(new Date(timestamp))} UTC`;
}
// Presentation labels only, scoped to the synthetic business. IDs/financial data stay intact.
export function accountLabel(businessId: string, id: string): string {
  const names: Record<string, string> = {
    A: 'Kitchen renovation',
    B: 'Bathroom renovation',
    C: 'Office renovation',
  };
  return businessId === 'business-demo' && Object.hasOwn(names, id) ? names[id]! : `Account ${id}`;
}
