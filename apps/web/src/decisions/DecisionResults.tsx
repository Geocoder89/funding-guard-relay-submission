import type { ReactNode } from 'react';
import type { SavedDecision } from '@funding-guard/contracts';
import type { TransferEvaluation } from '@funding-guard/domain';
import { storedPlan } from '../api/decision-response';
import { dateLabel, usd } from '../portfolio/format';
import { Assessment, AccountName, Positions, Trace, TransferList, statusLabel } from './Assessment';
import { Badge } from '../portfolio/Portfolio';
export function DecisionResults({
  decision: d,
  action,
  readOnly = false,
}: {
  decision: SavedDecision;
  readOnly?: boolean;
  action: (id: string | undefined, e: TransferEvaluation) => ReactNode;
}) {
  const original = d.results.original,
    alternatives = d.results.alternatives;
  const originalId = original.valid ? storedPlan(d, original.transfers, 'ORIGINAL')?.id : undefined;
  const shared =
    originalId !== undefined &&
    alternatives?.valid === true &&
    alternatives.candidates.some(
      (c) => storedPlan(d, c.transfers, 'ALTERNATIVE')?.id === originalId,
    );
  return (
    <>
      <aside className="fg-decision-assessment" aria-label="Original proposal assessment">
        <p className="fg-eyebrow">EVALUATION RESULT</p>
        <h2>Decision assessment</h2>
        {d.inputs.request.transfers.length ? (
          <>
            <p className="fg-muted">Original proposal · saved snapshot {d.snapshotVersion}</p>
            <TransferList decision={d} transfers={d.inputs.request.transfers} />
            <Assessment evaluation={original} decision={d} historical={readOnly} />
            {!shared && action(originalId, original)}
          </>
        ) : (
          <>
            <h3>Alternative search only</h3>
            <p className="fg-muted">
              No original transfer proposal was submitted. Review the permitted funding options for
              the selected destination.
            </p>
            {alternatives?.valid && (
              <p className="fg-match-note">{statusLabel(alternatives.selectionEligibility)}</p>
            )}
            {(d.inputs.request.alternativeDestinationAccountId === null ||
              (!original.valid &&
                original.issues.some((issue) => issue.code !== 'EMPTY_PLAN'))) && (
              <details className="fg-diagnostics">
                <summary>Original request diagnostics</summary>
                <Assessment evaluation={original} decision={d} historical={readOnly} />
              </details>
            )}
          </>
        )}
        {shared && (
          <p className="fg-match-note">
            {readOnly
              ? 'The original proposal matches this saved funding option.'
              : 'Your proposal matches a funding option. Review and record it once in Funding options.'}
          </p>
        )}
      </aside>
      <section className="fg-decision-options">
        <div className="fg-section-heading">
          <h2>02 · Funding options</h2>
          <small>{readOnly ? 'Saved backend ranking' : 'Backend-ranked plans'}</small>
        </div>
        {alternatives === null ? (
          <p className="fg-muted">
            Choose an alternative funding destination and evaluate to compare permitted funding
            options.
          </p>
        ) : !alternatives.valid ? (
          <div role="alert">
            <h3>Alternative assessment unavailable</h3>
            <ul>
              {alternatives.issues.map((i, n) => (
                <li key={n}>
                  {i.code}: {i.path}
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <>
            <div className="fg-option-overview">
              <Badge
                risk={
                  alternatives.status === 'BLOCKED_BY_EVIDENCE' ||
                  alternatives.coverage === 'PARTIAL_PLAN'
                }
              >
                {statusLabel(alternatives.status)}
              </Badge>
              <p>
                <AccountName decision={d} id={alternatives.destinationAccountId} />
              </p>
              <dl className="fg-decision-metrics">
                <div>
                  <dt>Baseline destination gap</dt>
                  <dd>{usd(alternatives.targetGapCents)}</dd>
                </div>
                <div>
                  <dt>Maximum fundable amount</dt>
                  <dd>{usd(alternatives.maximumFundableCents)}</dd>
                </div>
              </dl>
            </div>
            <p className="fg-muted">
              Full funding covers this destination only. Remaining portfolio gaps are shown for each
              plan. Plans follow the backend ranking; they are not globally optimal.
            </p>
            {alternatives.status === 'BLOCKED_BY_EVIDENCE' && (
              <div className="fg-notice">
                <strong>Evidence review required before selection</strong>
                <p>
                  These options are diagnostic. Review unresolved evidence before evaluating again.
                </p>
              </div>
            )}
            {alternatives.candidates.map((c, index) => {
              const id = storedPlan(d, c.transfers, 'ALTERNATIVE')?.id;
              const matchesOriginal = id !== undefined && id === originalId;
              return (
                <article
                  className={`fg-funding-option ${index === 0 ? 'fg-recommended' : ''}`}
                  key={id ?? `unavailable-${index}`}
                >
                  <div className="fg-section-heading">
                    <h3>
                      {index === 0
                        ? readOnly
                          ? 'Saved top-ranked option'
                          : 'Recommended funding plan'
                        : `Alternative ${index + 1}`}
                    </h3>
                    {index === 0 && <Badge>Rank 1</Badge>}
                  </div>
                  {matchesOriginal && (
                    <p className="fg-match-note">Your original proposal matches this plan.</p>
                  )}
                  <TransferList decision={d} transfers={c.transfers} />
                  <dl className="fg-outcome-values">
                    <div>
                      <dt>Amount funded</dt>
                      <dd>{usd(c.fundedAmountCents)}</dd>
                    </div>
                    <div>
                      <dt>Residual destination gap</dt>
                      <dd className={c.residualTargetGapCents > 0 ? 'fg-risk' : ''}>
                        {usd(c.residualTargetGapCents)}
                      </dd>
                    </div>
                    <div>
                      <dt>Soft reserve consumption</dt>
                      <dd>{usd(c.incrementalSoftReserveConsumptionCents)}</dd>
                    </div>
                  </dl>
                  {matchesOriginal ? (
                    <>
                      <p>
                        {readOnly && 'Saved eligibility: '}
                        {statusLabel(c.evaluation.selectionEligibility)}. Financial consequences are
                        shown in the original assessment.
                      </p>
                      {c.evaluation.postTransfer && (
                        <p className="fg-option-residual">
                          Remaining portfolio gap{' '}
                          <strong>{usd(c.evaluation.postTransfer.totalFundingGapCents)}</strong>
                        </p>
                      )}
                      {c.evaluation.postTransfer && (
                        <ul aria-label="Remaining portfolio gaps">
                          {c.evaluation.postTransfer.accounts
                            .filter((p) => p.fundingGapCents > 0)
                            .map((p) => (
                              <li key={p.accountId}>
                                <AccountName decision={d} id={p.accountId} />{' '}
                                {usd(p.fundingGapCents)}
                              </li>
                            ))}
                        </ul>
                      )}
                    </>
                  ) : (
                    <Assessment evaluation={c.evaluation} decision={d} historical={readOnly} />
                  )}
                  <details className="fg-diagnostics">
                    <summary>Soft reserve details &amp; stored plan</summary>
                    <ul>
                      {c.softReserveConsumption.map((s) => (
                        <li key={s.accountId}>
                          <AccountName decision={d} id={s.accountId} />: buffer{' '}
                          {usd(s.beforeBufferCents)} → {usd(s.afterBufferCents)}; consumed{' '}
                          {usd(s.consumedCents)}
                        </li>
                      ))}
                    </ul>
                    <p>Stored plan {id ?? 'unavailable'}</p>
                  </details>
                  {action(id, c.evaluation)}
                </article>
              );
            })}
            {!alternatives.candidates.length && (
              <div className="fg-no-plan">
                <h3>{statusLabel(alternatives.coverage)}</h3>
                <p>No stored alternative is available to select.</p>
                <details>
                  <summary>Baseline funding assessment</summary>
                  <Positions
                    funding={alternatives.baseline}
                    decision={d}
                    title="Alternative search baseline"
                  />
                  <Trace
                    exposure={alternatives.baselineExposure}
                    decision={d}
                    title="Alternative search baseline exposure"
                  />
                </details>
              </div>
            )}
            <details className="fg-diagnostics">
              <summary>Donor eligibility &amp; search diagnostics</summary>
              <ul>
                {alternatives.donors.map((donor) => (
                  <li key={donor.accountId}>
                    <AccountName decision={d} id={donor.accountId} />: permitted{' '}
                    {usd(donor.permittedCapacityCents)}, preferred{' '}
                    {usd(donor.permittedPreferredCapacityCents)} —{' '}
                    {donor.exclusionReasons.map(statusLabel).join(', ') || 'Eligible donor'}
                  </li>
                ))}
              </ul>
              <p>
                Search codes: {alternatives.status} · {alternatives.coverage} ·{' '}
                {alternatives.evidence} · {alternatives.selectionEligibility}
              </p>
              <ul>
                {alternatives.uncertainties.map((f, i) => (
                  <li key={i}>
                    {f.code}: {f.subjectId}
                  </li>
                ))}
              </ul>
            </details>
          </>
        )}
      </section>
      <details className="fg-decision-metadata">
        <summary>Saved decision details</summary>
        <p>
          Decision {d.id} · Snapshot {d.snapshotVersion} · Policy {d.policyVersion} · Engine{' '}
          {d.engineVersion}
        </p>
        <p>
          {dateLabel(d.asOf)} – {dateLabel(d.horizonEnd)} · Recorded {d.recordedAt}
        </p>
        <p>All assessments use this immutable saved snapshot. No funds are moved or reserved.</p>
      </details>
    </>
  );
}
