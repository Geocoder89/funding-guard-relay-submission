import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { EvaluationRequest, PortfolioResponse } from '@funding-guard/contracts';
import { fetchPortfolio } from '../api/client';
import { accountLabel, usd } from '../portfolio/format';
import { selectable } from './store';
import type { createDecisionStore } from './store';
import { initialProposal, proposal } from './proposal';
import type { TransferRow } from './proposal';
import { DecisionExperience } from './DecisionExperience';
export type DecisionStore = ReturnType<typeof createDecisionStore>;
const blank = (): TransferRow => ({ sourceAccountId: '', destinationAccountId: '', amount: '' });
export function Decisions({
  store,
  destination,
  initialRequest,
  blocked = false,
  onEvidence,
}: {
  store: DecisionStore;
  destination: string;
  initialRequest?: EvaluationRequest;
  blocked?: boolean;
  onEvidence: () => void;
}) {
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const [portfolio, setPortfolio] = useState<PortfolioResponse | null>(null),
    [loadError, setLoadError] = useState(false),
    [load, setLoad] = useState(0);
  const [initial] = useState(() =>
    initialProposal(initialRequest ?? state.decision?.inputs.request, destination),
  );
  const [rows, setRows] = useState<TransferRow[]>(initial.rows),
    [target, setTarget] = useState(initial.destination),
    [message, setMessage] = useState(''),
    [ack, setAck] = useState<string | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const draftError = useRef<HTMLParagraphElement>(null);
  const focusBrief = useRef(false);
  useEffect(() => {
    const controller = new AbortController();
    setPortfolio(null);
    setLoadError(false);
    const timeout = setTimeout(() => {
      controller.abort();
      setLoadError(true);
    }, 15000);
    void fetchPortfolio(controller.signal)
      .then((p) => {
        if (!controller.signal.aborted) setPortfolio(p);
      })
      .catch(() => {
        if (!controller.signal.aborted) setLoadError(true);
      })
      .finally(() => clearTimeout(timeout));
    return () => {
      clearTimeout(timeout);
      controller.abort();
      store.cancelEvaluation();
    };
  }, [load, store]);
  const edit = (next: () => void) => {
    if (store.edit()) {
      setAck(null);
      setMessage('');
      next();
    }
  };
  const disabled = blocked || state.busy || state.uncertain;
  const decision = state.decision;
  const recordButton = (planId: string | undefined, e: Parameters<typeof selectable>[0]) => (
    <div className="fg-actions">
      {planId && e.valid && e.selectionEligibility === 'REQUIRES_GAP_ACKNOWLEDGEMENT' && (
        <label className="fg-check">
          <input
            type="checkbox"
            checked={ack === planId}
            disabled={disabled || !!state.selection}
            onChange={(event) => setAck(event.target.checked ? planId : null)}
          />
          I acknowledge all remaining portfolio gaps listed for this plan.
        </label>
      )}
      <button
        className="fg-button fg-primary"
        disabled={
          !planId ||
          !selectable(e) ||
          disabled ||
          !!state.selection ||
          state.intelligenceInvalidated ||
          [
            'STALE_DECISION',
            'STALE_SNAPSHOT',
            'INCOMPATIBLE_DECISION',
            'DECISION_ALREADY_SELECTED',
            'IDEMPOTENCY_CONFLICT',
          ].includes(state.error?.code ?? '') ||
          (e.selectionEligibility === 'REQUIRES_GAP_ACKNOWLEDGEMENT' && ack !== planId)
        }
        onClick={() => {
          if (planId) void store.select(planId, ack === planId);
        }}
      >
        Record simulated decision
      </button>
      {!planId && <small>No stored plan is available.</small>}
    </div>
  );
  return (
    <>
      <header className="fg-heading fg-decision-heading">
        <div>
          <h1>Funding decisions</h1>
          <p>Understand the consequences of reallocating settled cash.</p>
        </div>
        <button
          type="button"
          ref={opener}
          className="fg-button fg-primary"
          disabled={disabled}
          onClick={() => {
            dialog.current?.showModal();
            dialog.current?.querySelector('select')?.focus();
          }}
        >
          {decision ? 'Edit proposal' : 'Edit & evaluate'}
        </button>
      </header>
      {state.uncertain && (
        <section role="alert" className="fg-recovery">
          <h2>Selection outcome is uncertain</h2>
          <p>
            Do not start another selection. The original attempt is retained across navigation and
            reload in this tab.
          </p>
          {state.attempt && (
            <>
              <p>
                Decision {state.attempt.decisionId} · plan {state.attempt.request.planId} · snapshot{' '}
                {state.attempt.request.expectedSnapshotVersion}
              </p>
              <button
                className="fg-button fg-primary"
                disabled={state.busy}
                onClick={() => void store.recover()}
              >
                Check and retry original selection
              </button>
            </>
          )}
          {!state.attempt && (
            <p>
              Recovery storage could not be read. Preserve this tab and inspect the saved decision
              through the API before another selection.
            </p>
          )}
        </section>
      )}
      {state.error && (
        <p role="alert">
          {state.error.code}
          {state.error.correlationId && ` · Reference ${state.error.correlationId}`}.{' '}
          {['STALE_DECISION', 'STALE_SNAPSHOT', 'INCOMPATIBLE_DECISION'].includes(state.error.code)
            ? 'Evaluate again against the current snapshot.'
            : state.error.code === 'DECISION_ALREADY_SELECTED'
              ? 'This decision already has a recorded selection.'
              : state.error.code === 'IDEMPOTENCY_CONFLICT'
                ? 'The selection key conflicts with another request; do not change the request to bypass it.'
                : 'Review the result before continuing.'}
        </p>
      )}
      {state.selection && (
        <section role="status" className="fg-recovery">
          <h2>Simulated decision recorded</h2>
          {state.selectionOrigin === 'EXISTING' && (
            <p>
              Existing server selection confirmed. This record does not confirm that the original
              request succeeded.
            </p>
          )}
          <p>
            Record {state.selection.id} · plan {state.selection.planId} ·{' '}
            {state.selection.selectedAt}
          </p>
          <p>No funds were moved or reserved. Settled balances are unchanged.</p>
        </section>
      )}
      <dialog
        ref={dialog}
        className="fg-proposal-dialog"
        aria-labelledby="fg-proposal-title"
        onClose={() => {
          if (focusBrief.current) {
            focusBrief.current = false;
            requestAnimationFrame(() =>
              (document.getElementById('fg-brief-title') ?? opener.current)?.focus(),
            );
          } else opener.current?.focus();
        }}
      >
        <div className="fg-proposal-dialog-header">
          <h2 id="fg-proposal-title">Edit funding proposal</h2>
          <button type="button" className="fg-button" onClick={() => dialog.current?.close()}>
            Close
          </button>
        </div>
        <div className="fg-proposal-dialog-body">
          {loadError ? (
            <p role="alert">
              Accounts could not be loaded.{' '}
              <button className="fg-button" onClick={() => setLoad((n) => n + 1)}>
                Retry accounts
              </button>
            </p>
          ) : !portfolio ? (
            <p role="status">Loading accounts…</p>
          ) : (
            <form
              onSubmit={async (event) => {
                event.preventDefault();
                try {
                  const input = proposal(
                    rows,
                    target,
                    portfolio.snapshot.accounts.map((a) => a.id),
                  );
                  setMessage('');
                  setAck(null);
                  await store.evaluate(input);
                  const evaluated = store.getSnapshot();
                  const result = evaluated.decision;
                  if (
                    result &&
                    (input.transfers.length
                      ? result.results.original.valid
                      : result.results.alternatives?.valid)
                  ) {
                    if (dialog.current?.open) {
                      focusBrief.current = true;
                      dialog.current.close();
                    }
                  } else {
                    setMessage(
                      evaluated.error
                        ? `Evaluation unavailable · ${evaluated.error.code}${evaluated.error.correlationId ? ' · Reference ' + evaluated.error.correlationId : ''}`
                        : 'The proposal could not be evaluated. Review the transfer rows and destination.',
                    );
                    requestAnimationFrame(() => draftError.current?.focus());
                  }
                } catch (error) {
                  setMessage(error instanceof Error ? error.message : 'Invalid proposal');
                  requestAnimationFrame(() => draftError.current?.focus());
                }
              }}
            >
              <fieldset disabled={disabled}>
                <legend className="fg-muted">
                  Add transfers, or remove all rows to explore alternatives only.
                </legend>
                {rows.map((row, index) => (
                  <div className="fg-transfer-row" key={index}>
                    {(['sourceAccountId', 'destinationAccountId'] as const).map((field) => (
                      <label key={field}>
                        {field === 'sourceAccountId' ? 'From account' : 'To account'} {index + 1}
                        <select
                          value={row[field]}
                          onChange={(event) =>
                            edit(() =>
                              setRows(
                                rows.map((r, i) =>
                                  i === index ? { ...r, [field]: event.target.value } : r,
                                ),
                              ),
                            )
                          }
                        >
                          <option value="">Choose account</option>
                          {portfolio.snapshot.accounts.map((a) => (
                            <option key={a.id} value={a.id}>
                              {accountLabel(portfolio.snapshot.businessId, a.id)}
                            </option>
                          ))}
                        </select>
                      </label>
                    ))}
                    <label>
                      Amount (USD) {index + 1}
                      <input
                        inputMode="decimal"
                        value={row.amount}
                        onChange={(event) =>
                          edit(() =>
                            setRows(
                              rows.map((r, i) =>
                                i === index ? { ...r, amount: event.target.value } : r,
                              ),
                            ),
                          )
                        }
                      />
                    </label>
                    <button
                      type="button"
                      className="fg-button"
                      onClick={() => edit(() => setRows(rows.filter((_, i) => i !== index)))}
                    >
                      Remove row {index + 1}
                    </button>
                    {row.sourceAccountId && (
                      <p className="fg-source-context">
                        {portfolio.evaluation.valid
                          ? (() => {
                              const position = portfolio.evaluation.funding.accounts.find(
                                (p) => p.accountId === row.sourceAccountId,
                              );
                              return position ? (
                                <>
                                  {accountLabel(portfolio.snapshot.businessId, row.sourceAccountId)}{' '}
                                  · Settled {usd(position.settledBalanceCents)} · Raw surplus{' '}
                                  {usd(position.rawSurplusCents)} · Preferred capacity{' '}
                                  {usd(position.preferredTransferableCapacityCents)}
                                  <small>
                                    Snapshot {portfolio.snapshot.version}. Capacity applies only to
                                    recorded eligible destinations; evaluation checks this proposal.
                                  </small>
                                </>
                              ) : (
                                'Capacity unavailable'
                              );
                            })()
                          : 'Financial assessment unavailable — evaluate for diagnostics.'}
                      </p>
                    )}
                  </div>
                ))}
                <button
                  type="button"
                  className="fg-button"
                  disabled={rows.length >= 50}
                  onClick={() => edit(() => setRows([...rows, blank()]))}
                >
                  Add transfer
                </button>
                <label className="fg-target">
                  Alternative funding destination
                  <select
                    value={target}
                    onChange={(event) => edit(() => setTarget(event.target.value))}
                  >
                    <option value="">No alternative search</option>
                    {portfolio.snapshot.accounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {accountLabel(portfolio.snapshot.businessId, a.id)}
                      </option>
                    ))}
                  </select>
                </label>
              </fieldset>
              {message && (
                <p role="alert" className="fg-experience-notice" ref={draftError} tabIndex={-1}>
                  {message}
                </p>
              )}
              {state.busy && <p role="status">Evaluating proposal…</p>}
              <button type="submit" className="fg-button fg-primary" disabled={disabled}>
                Evaluate proposal
              </button>
              <p className="fg-muted fg-composer-note">
                Evaluate without moving funds. Editing clears the previous actionable assessment.
              </p>
            </form>
          )}
        </div>
      </dialog>
      {state.busy && <p role="status">Request in progress…</p>}
      {decision ? (
        <DecisionExperience
          key={decision.id}
          decision={decision}
          action={recordButton}
          currentVersion={portfolio?.snapshot.version ?? null}
          invalidated={state.intelligenceInvalidated}
          onEvidence={onEvidence}
          onStale={store.invalidateDecision}
        />
      ) : (
        <section
          className="fg-experience-panel fg-assessment-empty"
          aria-label="Decision assessment"
        >
          <h2>
            {initialRequest ? 'Reassess with verified information' : 'Understand the impact first'}
          </h2>
          <p>
            Evaluate a proposal to compare funding gaps, receipt exposure and permitted
            alternatives.
          </p>
          <small>Simulation only. No money is moved or reserved.</small>
        </section>
      )}
    </>
  );
}
