import { useEffect, useState, useSyncExternalStore } from 'react';
import type { PortfolioResponse } from '@funding-guard/contracts';
import type { ReactNode } from 'react';
import { createPortfolioStore } from './store';
import type { PortfolioState } from './store';
import { accountLabel, dateLabel, usd } from './format';
import { AccountCoverage, grossRawSurplus } from './AccountCoverage';

export function Badge({ children, risk = false }: { children: ReactNode; risk?: boolean }) {
  return <span className={`fg-badge ${risk ? 'fg-badge-risk' : ''}`}>{children}</span>;
}
function Amount({ value, risk = false }: { value: number; risk?: boolean }) {
  return <span className={`fg-number ${risk && value > 0 ? 'fg-risk' : ''}`}>{usd(value)}</span>;
}
function Metric({
  label,
  value,
  note,
  risk = false,
}: {
  label: string;
  value: number | null;
  note: string;
  risk?: boolean;
}) {
  return (
    <div>
      <small>{label}</small>
      <strong>{value === null ? 'Unavailable' : <Amount value={value} risk={risk} />}</strong>
      <p>{note}</p>
    </div>
  );
}
function TableFrame({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="fg-table" role="region" aria-label={title} tabIndex={0}>
      {children}
    </div>
  );
}
function SnapshotMeta({ data }: { data: PortfolioResponse }) {
  return (
    <div className="fg-snapshot">
      <span>
        As of <strong>{dateLabel(data.snapshot.asOf)}</strong> · Through{' '}
        <strong>{dateLabel(data.snapshot.horizonEnd)}</strong> (inclusive)
      </span>
      <span>
        <Badge>Snapshot v{data.snapshot.version}</Badge>{' '}
        <Badge>Policy v{data.snapshot.policy.version}</Badge>{' '}
        <Badge>{data.snapshot.currency}</Badge>
      </span>
    </div>
  );
}
export function PortfolioView({
  state,
  refresh,
  onReview,
  reviewBlocked = false,
  onEvidence,
}: {
  state: PortfolioState;
  refresh: () => void;
  onReview?: (id: string) => void;
  reviewBlocked?: boolean;
  onEvidence?: () => void;
}) {
  const loading = state.status === 'loading';
  return (
    <>
      <header className="fg-heading fg-between">
        <div>
          <p className="fg-eyebrow">FINANCIAL OVERVIEW</p>
          <h1 id="page-title">Portfolio</h1>
          <p>See where settled cash meets your recorded commitments.</p>
        </div>
        <button className="fg-button" onClick={refresh} disabled={loading}>
          {loading ? 'Loading…' : 'Refresh portfolio'}
        </button>
      </header>
      <div aria-live="polite" aria-busy={loading}>
        {loading && (
          <div className="fg-empty" role="status">
            <span className="fg-loading-mark" aria-hidden="true" />
            <h2>Loading portfolio</h2>
            <p>
              Retrieving the current financial snapshot. Previous values are hidden while
              refreshing.
            </p>
          </div>
        )}
        {state.status === 'error' && (
          <div className="fg-empty" role="alert">
            <h2>Portfolio unavailable</h2>
            <p>
              We could not retrieve a usable snapshot. Check the local API connection and try again.
            </p>
            <p className="fg-error-detail">
              Code: <code>{state.error.code}</code>
              {state.error.correlationId && (
                <>
                  {' '}
                  · Reference: <code>{state.error.correlationId}</code>
                </>
              )}
            </p>
            <button className="fg-button fg-primary" onClick={refresh}>
              Retry
            </button>
          </div>
        )}
        {state.status === 'ready' && (
          <>
            <SnapshotMeta data={state.data} />
            {!state.data.evaluation.valid ? (
              <section className="fg-empty" role="alert">
                <h2>Financial assessment unavailable</h2>
                <p>
                  {state.data.snapshot.accounts.length === 0 && 'No accounts available. '}
                  The server reported an invalid snapshot. Financial positions cannot be presented
                  as assessed.
                </p>
                <ul>
                  {state.data.evaluation.issues.map((issue, i) => (
                    <li key={i}>
                      <code>{issue.code}</code> · {issue.path}
                    </li>
                  ))}
                </ul>
                <button className="fg-button" onClick={refresh}>
                  Retry
                </button>
              </section>
            ) : state.data.snapshot.accounts.length === 0 ? (
              <section className="fg-empty">
                <h2>No accounts available</h2>
                <p>This snapshot has no account positions to display.</p>
                <button className="fg-button" onClick={refresh}>
                  Refresh portfolio
                </button>
              </section>
            ) : (
              <PortfolioData
                data={state.data}
                reviewBlocked={reviewBlocked}
                {...(onReview ? { onReview } : {})}
                {...(onEvidence ? { onEvidence } : {})}
              />
            )}
          </>
        )}
      </div>
    </>
  );
}
function PortfolioData({
  data,
  onReview,
  reviewBlocked,
  onEvidence,
}: {
  data: PortfolioResponse;
  onReview?: (id: string) => void;
  reviewBlocked: boolean;
  onEvidence?: () => void;
}) {
  if (!data.evaluation.valid) return null;
  const { snapshot, evaluation } = data;
  const { funding, exposure, uncertainties } = evaluation;
  const name = (id: string) => accountLabel(snapshot.businessId, id);
  const obligationName = (id: string | null) => {
    const obligation = snapshot.obligations.find((item) => item.id === id);
    return obligation ? name(obligation.fundingAccountId) : null;
  };
  const material = uncertainties.some(({ code }) => code === 'UNRESOLVED_MATERIAL_EVIDENCE');
  const receipts = snapshot.expectedReceipts.filter((receipt) => receipt.status === 'EXPECTED');
  return (
    <>
      <section
        className="fg-evidence-brief fg-portfolio-brief"
        aria-label="Recorded financial position"
      >
        <div>
          <p className="fg-evidence-label">Recorded financial position</p>
          <h2>Cash and commitments</h2>
          <p>Expected receipts remain separate from settled cash.</p>
        </div>
        <div className="fg-portfolio-metrics">
          <Metric
            label="Settled cash"
            value={funding.totalSettledCents}
            note={`Across ${funding.accounts.length} accounts`}
          />
          <Metric
            label="Verified obligations"
            value={funding.totalCommittedCents}
            note="Through the horizon, including overdue and undated"
          />
          <Metric
            label="Gross raw surplus"
            value={grossRawSurplus(funding.accounts)}
            note="Before transfer permissions"
          />
          <Metric
            label="Account funding gaps"
            value={funding.totalFundingGapCents}
            note="Sum of separate account gaps"
            risk
          />
        </div>
      </section>
      {funding.totalFundingGapCents > 0 && (
        <a className="fg-button fg-mobile-funding-link" href="#funding-review-title">
          Go to funding review
        </a>
      )}
      {uncertainties.length > 0 && (
        <section
          className={`fg-notice${material ? ' fg-material-warning' : ''}`}
          aria-labelledby="uncertainty-title"
        >
          <h2 id="uncertainty-title">Unresolved information</h2>
          <p>
            These are diagnostic positions. Unresolved material information blocks decision
            selection.
          </p>
          <ul>
            {uncertainties.map((finding, i) => {
              const evidence = finding.code === 'UNRESOLVED_MATERIAL_EVIDENCE';
              const dueDate = finding.code === 'UNKNOWN_OBLIGATION_DUE_DATE';
              const label = evidence
                ? 'Evidence awaiting review'
                : dueDate
                  ? 'Obligation due date unknown'
                  : finding.code;
              const subject = evidence
                ? obligationName(
                    snapshot.evidence.find(({ id }) => id === finding.subjectId)
                      ?.matchedObligationId ?? null,
                  )
                : dueDate
                  ? obligationName(finding.subjectId)
                  : null;
              return (
                <li key={i}>
                  {label}
                  {subject && ` · ${subject}`}
                  <details>
                    <summary>Record reference</summary>
                    {finding.subjectId}
                    {finding.relatedId && ` · ${finding.relatedId}`}
                  </details>
                </li>
              );
            })}
          </ul>
          {onEvidence && material && (
            <button className="fg-button" onClick={onEvidence}>
              Open Evidence workspace
            </button>
          )}
        </section>
      )}
      <div className="fg-portfolio-layout">
        <AccountCoverage positions={funding.accounts} name={name} />
        <section
          className="fg-evidence-document fg-portfolio-attention"
          aria-labelledby="funding-review-title"
        >
          <h2 id="funding-review-title" tabIndex={-1}>
            Funding review
          </h2>
          {funding.totalFundingGapCents === 0 && <p>No recorded account funding gaps.</p>}
          {reviewBlocked && (
            <p role="status">
              Resolve the active evidence or selection request before opening a new funding review.
            </p>
          )}
          {funding.accounts
            .filter((position) => position.fundingGapCents > 0)
            .map((position) => (
              <article key={position.accountId}>
                <h3>{name(position.accountId)}</h3>
                <strong className="fg-risk fg-portfolio-gap">
                  {usd(position.fundingGapCents)}
                </strong>
                <p>
                  {usd(position.obligationShortfallCents)} obligation shortfall ·{' '}
                  {usd(position.reserveDeficiencyCents)} reserve deficiency
                </p>
                {onReview && (
                  <button
                    className="fg-button fg-primary"
                    disabled={reviewBlocked}
                    aria-label={`Review funding options for ${name(position.accountId)}`}
                    onClick={() => onReview(position.accountId)}
                  >
                    Review funding options
                  </button>
                )}
              </article>
            ))}
          <details className="fg-evidence-disclosure">
            <summary>Expected receipts · {receipts.length} recorded</summary>
            <p>Contingent future inflows, separate from settled cash.</p>
            {receipts.length ? (
              <ul>
                {receipts.map((r) => (
                  <li key={r.id}>
                    {usd(r.amountCents)} · {name(r.destinationAccountId)} ·{' '}
                    {dateLabel(r.expectedDate)}
                  </li>
                ))}
              </ul>
            ) : (
              <p>No expected receipts recorded.</p>
            )}
          </details>
        </section>
      </div>
      <details className="fg-evidence-disclosure fg-portfolio-diagnostics">
        <summary>Reserves, obligations, receipts and exposure details</summary>
        <section className="fg-section" aria-labelledby="positions-title">
          <h2 id="positions-title">Reserves and funding capacity</h2>
          <p className="fg-muted">
            Raw surplus is before permissions. Transferable capacity applies only to the eligible
            destinations listed below.
          </p>
          <TableFrame title="Account reserves and capacity">
            <table>
              <caption className="fg-sr-only">
                Authoritative account reserves, shortfalls and capacities in USD
              </caption>
              <thead>
                <tr>
                  <th scope="col">Account / project</th>
                  <th scope="col">Hard reserve</th>
                  <th scope="col">Soft reserve</th>
                  <th scope="col">Obligation shortfall</th>
                  <th scope="col">Reserve deficiency</th>
                  <th scope="col">Raw surplus</th>
                  <th scope="col">Preferred capacity</th>
                </tr>
              </thead>
              <tbody>
                {funding.accounts.map((p) => (
                  <tr key={p.accountId}>
                    <th scope="row">
                      {name(p.accountId)}
                      <small>
                        {p.accountId} ·{' '}
                        {snapshot.accounts.find((a) => a.id === p.accountId)?.projectId ??
                          'Unassigned'}
                      </small>
                    </th>
                    <td>
                      <Amount value={p.hardReserveCents} />
                    </td>
                    <td>
                      <Amount value={p.softReserveCents} />
                    </td>
                    <td>
                      <Amount value={p.obligationShortfallCents} risk />
                    </td>
                    <td>
                      <Amount value={p.reserveDeficiencyCents} risk />
                    </td>
                    <td>
                      <Amount value={p.rawSurplusCents} />
                    </td>
                    <td>
                      <Amount value={p.preferredCapacityCents} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableFrame>
          <div className="fg-gap-summary">
            <span>
              Portfolio obligation shortfall{' '}
              <strong>
                <Amount value={funding.totalObligationShortfallCents} risk />
              </strong>
            </span>
            <span>
              Portfolio reserve deficiency{' '}
              <strong>
                <Amount value={funding.totalReserveDeficiencyCents} risk />
              </strong>
            </span>
          </div>
          <TableFrame title="Permission-aware transferable capacity">
            <table>
              <caption className="fg-sr-only">
                Transferable capacities apply only to the listed destination accounts
              </caption>
              <thead>
                <tr>
                  <th scope="col">Account</th>
                  <th scope="col">Transferable surplus</th>
                  <th scope="col">Preferred transferable capacity</th>
                  <th scope="col">Eligible destinations</th>
                </tr>
              </thead>
              <tbody>
                {funding.accounts.map((p) => (
                  <tr key={p.accountId}>
                    <th scope="row">{name(p.accountId)}</th>
                    <td>
                      <Amount value={p.transferableSurplusCents} />
                    </td>
                    <td>
                      <Amount value={p.preferredTransferableCapacityCents} />
                    </td>
                    <td>
                      {p.eligibleDestinationAccountIds.length
                        ? p.eligibleDestinationAccountIds.map(name).join(', ')
                        : 'None'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableFrame>
        </section>
        <section className="fg-section" aria-labelledby="obligations-title">
          <h2 id="obligations-title">Recorded obligations</h2>
          <p className="fg-muted">
            Only current verified revisions contribute amounts. Undated open obligations are
            included conservatively; items beyond the horizon are not certified funded.
          </p>
          {snapshot.obligations.length === 0 ? (
            <p>No obligations recorded.</p>
          ) : (
            <TableFrame title="Recorded obligations and revisions">
              <table>
                <caption className="fg-sr-only">
                  Recorded obligations and current revision identifiers
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Obligation / account</th>
                    <th scope="col">Outstanding</th>
                    <th scope="col">Due date</th>
                    <th scope="col">Assessment scope</th>
                    <th scope="col">Current revision</th>
                  </tr>
                </thead>
                <tbody>
                  {snapshot.obligations.map((o) => {
                    const position = funding.accounts.find(
                      (p) => p.accountId === o.fundingAccountId,
                    );
                    const scope = position?.includedObligationIds.includes(o.id)
                      ? 'Included'
                      : position?.outsideHorizonObligationIds.includes(o.id)
                        ? 'Outside horizon'
                        : 'Not included';
                    return (
                      <tr key={o.id}>
                        <th scope="row">
                          {o.id}
                          <small>{name(o.fundingAccountId)}</small>
                        </th>
                        <td>
                          <Amount value={o.outstandingAmountCents} />
                        </td>
                        <td>{dateLabel(o.dueDate)}</td>
                        <td>
                          {scope}
                          <small>
                            {o.status}
                            {o.mandatory ? ' · Mandatory' : ''}
                          </small>
                        </td>
                        <td className="fg-revision-id">
                          {data.obligationRevisions.find((r) => r.obligationId === o.id)
                            ?.currentRevisionId ?? 'Unavailable'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </TableFrame>
          )}
        </section>
        <section className="fg-section" aria-labelledby="receipts-title">
          <div className="fg-section-heading">
            <h2 id="receipts-title">Expected receipts</h2>
            <Badge>Not settled cash</Badge>
          </div>
          <p className="fg-muted">
            Contingent future inflows. These amounts do not increase cash or transferable capacity.
          </p>
          {receipts.length === 0 ? (
            <p>No expected receipts recorded.</p>
          ) : (
            <TableFrame title="Expected receipts, separate from settled cash">
              <table>
                <caption className="fg-sr-only">
                  Expected receipts excluded from settled cash
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Receipt / destination</th>
                    <th scope="col">Expected amount</th>
                    <th scope="col">Expected date</th>
                    <th scope="col">Current exposure</th>
                  </tr>
                </thead>
                <tbody>
                  {receipts.map((r) => (
                    <tr key={r.id}>
                      <th scope="row">
                        {r.id}
                        <small>{name(r.destinationAccountId)}</small>
                      </th>
                      <td>
                        <Amount value={r.amountCents} />
                      </td>
                      <td>{dateLabel(r.expectedDate)}</td>
                      <td>
                        <Badge risk={exposure.receipts.receiptIds.includes(r.id)}>
                          {exposure.receipts.receiptIds.includes(r.id)
                            ? 'Potentially affected'
                            : 'No current exposure identified'}
                        </Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableFrame>
          )}
        </section>
        <section className="fg-portfolio-note" aria-labelledby="exposure-title">
          <h2 id="exposure-title">Downstream exposure</h2>
          <p>
            Potentially affected receipts:{' '}
            <strong className="fg-number">{usd(exposure.receipts.totalAmountCents)}</strong>.
            Exposure is contingent, not a predicted loss or payment delay.
          </p>
          {exposure.potentiallyAffectedObligationIds.length > 0 && (
            <p>
              Potentially affected obligations:{' '}
              {exposure.potentiallyAffectedObligationIds.join(', ')}.
            </p>
          )}
          {exposure.affectedMilestoneIds.length > 0 && (
            <p>
              Affected milestones:{' '}
              {exposure.affectedMilestoneIds
                .map((id) => snapshot.milestones.find((m) => m.id === id)?.name ?? id)
                .join(', ')}
              .
            </p>
          )}
          {exposure.dependencies.length > 0 && (
            <ul className="fg-trace">
              {exposure.dependencies.map((edge) => (
                <li key={edge.id}>
                  {edge.fromNodeId} → {edge.toNodeId}
                </li>
              ))}
            </ul>
          )}
          <p>
            Snapshot loaded from the API. Refresh to check for updates; this view does not subscribe
            to changes.
          </p>
        </section>
      </details>
    </>
  );
}
export function Portfolio(
  props: Pick<Parameters<typeof PortfolioView>[0], 'onReview' | 'reviewBlocked' | 'onEvidence'>,
) {
  const [store] = useState(() => createPortfolioStore());
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot);
  useEffect(() => {
    void store.refresh();
    return () => store.cancel();
  }, [store]);
  return (
    <PortfolioView
      {...props}
      state={state}
      refresh={() => {
        void store.refresh();
      }}
    />
  );
}
