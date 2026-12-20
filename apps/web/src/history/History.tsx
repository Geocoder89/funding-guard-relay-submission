import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { DecisionDetail, EvaluationRequest, SavedDecision } from '@funding-guard/contracts';
import { fetchDecisionHistory } from '../api/evidence';
import { fetchDecision } from '../api/decisions';
import { createPageStore, createDetailStore } from './store';
import { DecisionResults } from '../decisions/DecisionResults';
import { statusLabel } from '../decisions/Assessment';
import { usd, accountLabel, timestampLabel } from '../portfolio/format';
import { Badge } from '../portfolio/Portfolio';

function proposalTitle({ inputs }: SavedDecision) {
  const { transfers, alternativeDestinationAccountId: destination } = inputs.request;
  const name = (id: string) => accountLabel(inputs.snapshot.businessId, id);
  if (transfers.length === 1) {
    const transfer = transfers[0]!;
    return `${name(transfer.sourceAccountId)} → ${name(transfer.destinationAccountId)} · ${usd(transfer.amountCents)}`;
  }
  if (transfers.length) return `Proposal with ${transfers.length} transfers`;
  return destination ? `Funding options for ${name(destination)}` : 'Saved funding assessment';
}

function SavedOutcome({ decision }: { decision: SavedDecision }) {
  const { alternatives, original } = decision.results;
  const proposed = decision.inputs.request.transfers.length > 0;
  const evaluation = proposed
    ? original
    : alternatives?.valid
      ? alternatives.candidates[0]?.evaluation
      : undefined;
  const after = evaluation?.valid ? evaluation.postTransfer : null;
  const newlyExposed = evaluation?.valid ? evaluation.exposureChanges?.newlyExposed : undefined;
  const eligibility = proposed
    ? original.selectionEligibility
    : (evaluation?.selectionEligibility ?? alternatives?.selectionEligibility);
  return (
    <div className="fg-history-outcome">
      <p>
        {proposed
          ? 'Original proposal'
          : evaluation
            ? 'Saved top-ranked option'
            : 'Alternatives search'}
        {' · '}
        {evaluation?.valid
          ? `${statusLabel(evaluation.movement)} at saved snapshot`
          : 'Saved movement assessment unavailable'}
        {evaluation?.valid &&
          evaluation.evidence !== 'CLEAR' &&
          ` · ${statusLabel(evaluation.evidence)}`}
      </p>
      {eligibility && (
        <Badge risk={eligibility === 'BLOCKED'}>{statusLabel(eligibility)} at saved snapshot</Badge>
      )}
      <dl className="fg-history-values">
        <div>
          <dt>Portfolio gap after transfer</dt>
          <dd>{after ? usd(after.totalFundingGapCents) : 'Unavailable'}</dd>
        </div>
        <div>
          <dt>Obligation shortfall after transfer</dt>
          <dd>{after ? usd(after.totalObligationShortfallCents) : 'Unavailable'}</dd>
        </div>
        <div>
          <dt>New contingent receipt exposure</dt>
          <dd>{newlyExposed ? usd(newlyExposed.totalAmountCents) : 'Unavailable'}</dd>
        </div>
      </dl>
    </div>
  );
}

export function History({
  revision,
  onReassess,
  blocked,
}: {
  revision: number;
  onReassess: (request: EvaluationRequest) => void;
  blocked: boolean;
}) {
  const [store] = useState(() =>
    createPageStore(fetchDecisionHistory, (x: DecisionDetail) => x.decision.id),
  );
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const [details] = useState(() => createDetailStore(fetchDecision));
  const {
    detail,
    error,
    busy: opening,
    id: selected,
  } = useSyncExternalStore(details.subscribe, details.getSnapshot, details.getSnapshot);
  const detailRegion = useRef<HTMLElement>(null);
  useEffect(() => {
    void store.refresh();
    details.clear();
    return () => {
      store.cancel();
      details.clear();
    };
  }, [store, details, revision]);
  useEffect(() => {
    if (detail || error) {
      detailRegion.current?.focus({ preventScroll: true });
      detailRegion.current?.scrollIntoView({ block: 'start' });
    }
  }, [detail, error]);
  return (
    <>
      <header className="fg-heading fg-evidence-header">
        <div>
          <p className="fg-eyebrow">DECISION REGISTER</p>
          <h1>Decision history</h1>
          <p>Review saved funding assessments and simulated selections in recording order.</p>
        </div>
        <button
          className="fg-button"
          onClick={() => {
            details.clear();
            void store.refresh();
          }}
        >
          Refresh history
        </button>
      </header>
      {state.error && (
        <p role="alert">
          {state.error.code} {state.error.correlationId}
        </p>
      )}
      {state.busy && <p role="status">Loading decisions…</p>}
      {state.loaded && !state.items.length && (
        <section className="fg-empty">
          <h2>No saved decisions</h2>
          <p>
            Evaluate a funding proposal or search for alternatives to create a saved assessment.
          </p>
        </section>
      )}
      {state.items.length > 0 && (
        <ol className="fg-history-timeline" aria-label="Saved assessments, newest first">
          {state.items.map((d) => (
            <li key={d.decision.id}>
              <article className="fg-evidence-document fg-history-entry">
                <div className="fg-section-heading">
                  <p className="fg-evidence-label">
                    Saved snapshot {d.decision.snapshotVersion} ·{' '}
                    <time dateTime={d.decision.recordedAt}>
                      {timestampLabel(d.decision.recordedAt)}
                    </time>
                  </p>
                  <Badge>
                    {d.selection ? 'Simulated selection recorded' : 'No selection recorded'}
                  </Badge>
                </div>
                <h2>{proposalTitle(d.decision)}</h2>
                <SavedOutcome decision={d.decision} />
                <div className="fg-history-entry-action">
                  <button
                    className="fg-button"
                    aria-pressed={selected === d.decision.id}
                    onClick={() => void details.open(d.decision.id)}
                  >
                    Inspect saved assessment
                  </button>
                  <small>
                    {d.current.stale
                      ? 'Older than the current snapshot at last read'
                      : 'Matches the snapshot at last read'}
                  </small>
                </div>
                <details>
                  <summary>Saved record identifiers</summary>
                  <p>
                    Decision {d.decision.id} · Recorded {d.decision.recordedAt}
                  </p>
                  <p>
                    Policy {d.decision.policyVersion} · Engine {d.decision.engineVersion}
                  </p>
                  {d.selection && (
                    <p>
                      Selection {d.selection.id} · Plan {d.selection.planId}
                    </p>
                  )}
                </details>
              </article>
            </li>
          ))}
        </ol>
      )}
      {state.next && (
        <button className="fg-button" disabled={state.busy} onClick={() => void store.more()}>
          Load more decisions
        </button>
      )}
      <section
        className="fg-history-open"
        ref={detailRegion}
        tabIndex={-1}
        aria-label="Saved decision detail"
      >
        {opening && <p role="status">Retrieving current decision detail…</p>}
        {error && (
          <div className="fg-notice" role="alert">
            <h2>Saved decision detail unavailable</h2>
            <p>
              {error.code} {error.correlationId}
            </p>
            <button
              className="fg-button"
              onClick={() => {
                if (selected) void details.open(selected);
              }}
            >
              Retry detail
            </button>
          </div>
        )}
        {detail && <HistoryDetail detail={detail} blocked={blocked} onReassess={onReassess} />}
      </section>
    </>
  );
}

export function HistoryDetail({
  detail,
  blocked,
  onReassess,
}: {
  detail: DecisionDetail;
  blocked: boolean;
  onReassess: (request: EvaluationRequest) => void;
}) {
  const { decision, selection, current } = detail;
  const selectedPlan =
    selection && decision.results.plans.find(({ id }) => id === selection.planId);
  const name = (id: string) => accountLabel(decision.inputs.snapshot.businessId, id);
  return (
    <section className="fg-history-detail">
      <div className="fg-evidence-brief">
        <p className="fg-evidence-label">Read-only historical assessment</p>
        <h2>{proposalTitle(decision)}</h2>
        <p>
          Saved snapshot {decision.snapshotVersion} · Current snapshot at detail read{' '}
          {current.snapshotVersion}
        </p>
        <p>
          {current.stale
            ? 'Stale: reassess before considering a new choice.'
            : 'The snapshot matched at the detail read. This assessment is read-only.'}
        </p>
      </div>
      <SavedOutcome decision={decision} />
      <section className="fg-evidence-document fg-history-selection">
        <h3>{selection ? 'Recorded simulated selection' : 'No selection recorded'}</h3>
        {selection ? (
          <>
            <p>
              Recorded{' '}
              <time dateTime={selection.selectedAt}>{timestampLabel(selection.selectedAt)}</time> ·
              Residual gaps acknowledged{' '}
              {selection.acknowledgements.residualPortfolioGaps ? 'Yes' : 'No'}
            </p>
            {selectedPlan ? (
              <ul>
                {selectedPlan.transfers.map((transfer, i) => (
                  <li key={i}>
                    {name(transfer.sourceAccountId)} → {name(transfer.destinationAccountId)} ·{' '}
                    {usd(transfer.amountCents)}
                  </li>
                ))}
              </ul>
            ) : (
              <p>Saved plan details unavailable.</p>
            )}
            <p>No funds were moved or reserved.</p>
          </>
        ) : (
          <p>
            Eligibility is part of the saved assessment. Recording a simulated choice is a separate
            action.
          </p>
        )}
      </section>
      <div className="fg-history-reassess">
        <button
          className="fg-button fg-primary"
          disabled={blocked}
          onClick={() => {
            if (!blocked) onReassess(structuredClone(decision.inputs.request));
          }}
        >
          Reassess with current information
        </button>
        <p>
          {blocked
            ? 'Resolve the active evidence or selection request before reassessing.'
            : 'Opens the saved request for a new evaluation against current information.'}
        </p>
      </div>
      <details className="fg-evidence-disclosure">
        <summary>Saved inputs, financial assessment and identifiers</summary>
        <p>
          Decision {decision.id} · Recorded {decision.recordedAt} · Policy {decision.policyVersion}{' '}
          · Engine {decision.engineVersion}
        </p>
        {selection && (
          <p>
            Simulated record {selection.id} · Plan {selection.planId}
          </p>
        )}
        <div className="fg-decision-grid">
          <DecisionResults decision={decision} action={() => null} readOnly />
        </div>
      </details>
    </section>
  );
}
