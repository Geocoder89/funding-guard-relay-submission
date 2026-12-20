import type { AccountFundingPosition } from '@funding-guard/domain';
import { usd } from './format';

export function coverageScale(positions: readonly AccountFundingPosition[]): number {
  return positions.reduce(
    (scale, account) => Math.max(scale, account.settledBalanceCents, account.requiredCents),
    0,
  );
}

// Aesthetic units only. Integer division avoids unsafe multiplication of large cent values.
export function coverageShare(cents: number, scale: number): string {
  if (scale === 0) return '0%';
  return `${Number((BigInt(cents) * 10000n) / BigInt(scale)) / 100}%`;
}

export function grossRawSurplus(positions: readonly AccountFundingPosition[]): number | null {
  const total = positions.reduce((cents, account) => cents + BigInt(account.rawSurplusCents), 0n);
  return total <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(total) : null;
}

const legend = [
  ['covered', 'Cash covering obligations'],
  ['reserved', 'Cash covering hard reserve'],
  ['surplus', 'Raw surplus'],
  ['shortfall', 'Unfunded obligations'],
  ['deficiency', 'Unfunded hard reserve'],
] as const;

export function AccountCoverage({
  positions,
  name,
}: {
  positions: readonly AccountFundingPosition[];
  name: (id: string) => string;
}) {
  const scale = coverageScale(positions);
  return (
    <section className="fg-evidence-document fg-coverage" aria-labelledby="accounts-title">
      <h2 id="accounts-title">Project accounts</h2>
      <p className="fg-muted">
        Account coverage on a shared scale from {usd(0)} to {usd(scale)}.
      </p>
      {positions.length === 0 && <p>No assessed account positions are available.</p>}
      <ul className="fg-coverage-legend" aria-label="Coverage chart key">
        {legend.map(([kind, label]) => (
          <li key={kind}>
            <span className={`fg-coverage-${kind}`} aria-hidden="true" />
            {label}
          </li>
        ))}
      </ul>
      {scale > 0 && (
        <div className="fg-coverage-markers" aria-hidden="true">
          <span>{usd(0)}</span>
          <span>{usd(Math.floor(scale / 2))}</span>
          <span>{usd(scale)}</span>
        </div>
      )}
      {positions.map((p) => {
        const amounts = [
          p.committedCents - p.obligationShortfallCents,
          p.hardReserveCents - p.reserveDeficiencyCents,
          p.rawSurplusCents,
          p.obligationShortfallCents,
          p.reserveDeficiencyCents,
        ];
        return (
          <article className="fg-coverage-row" key={p.accountId}>
            <div className="fg-section-heading">
              <h3>{name(p.accountId)}</h3>
              <strong className={p.fundingGapCents > 0 ? 'fg-risk' : 'fg-safe'}>
                {p.fundingGapCents > 0
                  ? `${usd(p.fundingGapCents)} gap`
                  : `${usd(p.rawSurplusCents)} raw surplus`}
              </strong>
            </div>
            <div className="fg-coverage-bar" aria-hidden="true">
              {legend.map(([kind], i) => (
                <span
                  key={kind}
                  className={`fg-coverage-${kind}`}
                  style={{ width: coverageShare(amounts[i]!, scale) }}
                />
              ))}
            </div>
            <p className="fg-coverage-amounts">
              <span>
                Settled cash <strong>{usd(p.settledBalanceCents)}</strong>
              </span>
              <span>
                Obligations <strong>{usd(p.committedCents)}</strong>
              </span>
            </p>
            <details className="fg-coverage-account-details">
              <summary>
                {p.eligibleDestinationAccountIds.length === 0
                  ? 'No eligible outgoing destinations'
                  : 'Coverage and transfer limits'}
              </summary>
              <p>Account {p.accountId}</p>
              <dl>
                {legend.map(([kind, label], i) => (
                  <div key={kind}>
                    <dt>{label}</dt>
                    <dd>{usd(amounts[i]!)}</dd>
                  </div>
                ))}
                <div>
                  <dt>Hard reserve requirement</dt>
                  <dd>{usd(p.hardReserveCents)}</dd>
                </div>
                <div>
                  <dt>Soft reserve target</dt>
                  <dd>{usd(p.softReserveCents)}</dd>
                </div>
                <div>
                  <dt>Permission-aware transferable surplus</dt>
                  <dd>{usd(p.transferableSurplusCents)}</dd>
                </div>
              </dl>
              <p>
                Eligible destinations ·{' '}
                {p.eligibleDestinationAccountIds.map(name).join(', ') || 'None'}
              </p>
            </details>
          </article>
        );
      })}
      <p className="fg-muted">
        Raw surplus is measured after obligations and hard reserve. Outgoing permissions and soft
        reserve preferences constrain funding options.
      </p>
    </section>
  );
}
