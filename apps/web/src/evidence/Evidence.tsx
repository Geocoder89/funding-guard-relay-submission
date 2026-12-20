import { AiSparkle } from '../AiSparkle';
import { extractionRequestSchema } from '@funding-guard/contracts';
import { adoptionControls, chooseAdoption, acknowledgeAdoption } from './adoption-controls';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { EvidenceResponse, PortfolioResponse } from '@funding-guard/contracts';
import { fetchPortfolio, ApiError } from '../api/client';
import { fetchEvidence, sameObservation } from '../api/evidence';
import { boundedRead, createPageStore } from '../history/store';
import type { createEvidenceMutationStore } from './store';
import { emptyEvidenceDraft, evidenceInput, reviewInput, formError } from './forms';
import type { EvidenceDraft, ReviewDraft } from './forms';
import { usd, dateLabel, timestampLabel, accountLabel } from '../portfolio/format';
import { EvidenceRecord, ReportedCandidates } from './EvidenceRecord';
import { EvidenceDialog } from './EvidenceDialog';
import { terminalReceiptLimit } from './terminal-recovery';
export { EvidenceRecord } from './EvidenceRecord';
const reviewErrors: Record<string, string> = {
  STALE_SNAPSHOT:
    'Financial state changed. Refresh current information and reconsider the correction.',
  STALE_REVISION:
    'The obligation revision changed. Refresh and review again; an old compared revision may require dismissal and new evidence.',
  EVIDENCE_ALREADY_REVIEWED:
    'This evidence already has a review. Refresh to inspect the preserved outcome.',
  INVALID_REVIEW_TARGET:
    'Choose a supported open obligation. Known matched evidence cannot be reassigned.',
  INVALID_FINANCIAL_CORRECTION:
    'This correction would produce an invalid financial aggregate. No revision or review was committed.',
};
export type EvidenceStore = ReturnType<typeof createEvidenceMutationStore>;
function FormAlert({ message }: { message: string }) {
  const alert = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    alert.current?.focus();
  }, [message]);
  return (
    <p ref={alert} tabIndex={-1} role="alert" className="fg-notice">
      {message}
    </p>
  );
}
function MutationError({ error }: { error: ApiError }) {
  return (
    <p role="alert">
      {error.code}
      {error.correlationId && ` · Reference ${error.correlationId}`}{' '}
      {Object.hasOwn(reviewErrors, error.code) ? reviewErrors[error.code] : ''}
    </p>
  );
}
export function MutationNotice({
  store,
  compact = false,
}: {
  store: EvidenceStore;
  compact?: boolean;
}) {
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const intent = state.intent;
  const [selectedReceipt, setSelectedReceipt] = useState<{
    intent: NonNullable<typeof intent>;
    file: File;
  } | null>(null);
  const receipt = selectedReceipt?.intent === intent ? selectedReceipt.file : null;
  const [previousControls, setControls] = useState(() => adoptionControls(null, intent));
  const controls = adoptionControls(previousControls, intent);
  // Reset before committing controls for a different/completed mutation; no stale-ack frame.
  if (controls !== previousControls) setControls(controls);
  const { chosen, acknowledged: ack } = controls;
  return (
    <>
      {state.uncertain && (
        <section className="fg-notice" role="alert">
          <h2>Evidence mutation outcome uncertain</h2>
          <p>
            Do not submit or review again. Evidence mutations have no idempotency key and are never
            automatically retried.
          </p>
          {intent && (
            <details>
              <summary>
                Preserved submitted intent · snapshot {intent.request.expectedSnapshotVersion}
              </summary>
              <pre className="fg-source-text">{JSON.stringify(intent, null, 2)}</pre>
            </details>
          )}
          <button
            className="fg-button"
            disabled={state.busy}
            onClick={() => void store.reconcile()}
          >
            Reconcile from server records
          </button>
          {intent && store.canAcknowledgeTerminalExtraction() && (
            <>
              <p>
                A reviewed terminal receipt can retire this browser journal. The original source and
                accounting debit are preserved.
              </p>
              <label>
                Reviewed terminal receipt
                <input
                  type="file"
                  accept=".json,application/json"
                  disabled={state.busy}
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    setSelectedReceipt(file ? { intent, file } : null);
                  }}
                />
              </label>
              <button
                className="fg-button"
                disabled={state.busy || !receipt || receipt.size > terminalReceiptLimit}
                onClick={async () => {
                  if (!receipt) return;
                  const text = await receipt.text().catch(() => '');
                  if (store.getSnapshot().intent === intent)
                    await store.acknowledgeTerminalExtraction(text);
                }}
              >
                Acknowledge terminal extraction
              </button>
            </>
          )}
          {state.reconciliation && (
            <>
              <p>
                Authoritative portfolio snapshot {state.reconciliation.portfolio.snapshot.version}.{' '}
                {state.reconciliation.complete
                  ? 'Evidence history exhausted.'
                  : 'History scan reached its bound; absence does not establish failure.'}
              </p>
              {intent && intent.kind !== 'REVIEW' && (
                <>
                  <label>
                    Existing record to adopt
                    <select
                      value={chosen}
                      onChange={(e) => {
                        setControls((previous) => chooseAdoption(previous, intent, e.target.value));
                      }}
                    >
                      <option value="">
                        Choose only after inspecting the source and observation
                      </option>
                      {state.reconciliation.items
                        .filter((e) => sameObservation(e, intent.request))
                        .map((e) => (
                          <option key={e.id} value={e.id}>
                            {e.id} · {e.status} · {e.recordedAt}
                          </option>
                        ))}
                    </select>
                  </label>
                  <label className="fg-check">
                    <input
                      type="checkbox"
                      checked={ack}
                      onChange={(e) =>
                        setControls((previous) =>
                          acknowledgeAdoption(previous, intent, e.target.checked),
                        )
                      }
                    />
                    I inspected this existing record and want to use it. This does not prove the
                    original submission succeeded.
                  </label>
                  <button
                    className="fg-button"
                    disabled={
                      state.busy ||
                      !chosen ||
                      !ack ||
                      state.reconciliation.portfolio.snapshot.version <=
                        intent.request.expectedSnapshotVersion
                    }
                    onClick={() => {
                      if (store.getSnapshot().intent === intent) store.adoptSubmission(chosen, ack);
                    }}
                  >
                    Adopt inspected existing record
                  </button>
                  {state.reconciliation.portfolio.snapshot.version <=
                    intent.request.expectedSnapshotVersion && (
                    <p>
                      The original expected version is still current. An in-flight submission cannot
                      yet be excluded; preserve uncertainty and reconcile again.
                    </p>
                  )}
                  <p>
                    No matching record? Preserve uncertainty and reconcile again; no new submission
                    is sent.
                  </p>
                </>
              )}
            </>
          )}
        </section>
      )}
      {state.busy && <p role="status">Evidence request in progress…</p>}
      {state.error && <MutationError error={state.error} />}
      {state.archivedExtraction && (
        <details>
          <summary>Acknowledged terminal extraction</summary>
          <p>{state.archivedExtraction.sourceReference}</p>
          <pre className="fg-source-text">{state.archivedExtraction.originalText}</pre>
        </details>
      )}
      {state.rejectedExtraction && (
        <details>
          <summary>
            Preserved source from rejected extraction · snapshot{' '}
            {state.rejectedExtraction.expectedSnapshotVersion}
          </summary>
          <p>The extraction was rejected. Review current facts before submitting a new request.</p>
          <p>
            {state.rejectedExtraction.sourceReference} · {state.rejectedExtraction.observedAt}
          </p>
          <pre className="fg-source-text">{state.rejectedExtraction.originalText}</pre>
        </details>
      )}
      {state.note && (
        <p role="status" className="fg-notice">
          {state.note}
        </p>
      )}
      {state.record && compact && (
        <details className="fg-evidence-update">
          <summary>
            {state.record.status === 'PENDING_REVIEW'
              ? 'Evidence awaiting verification'
              : state.record.status === 'CONFIRMED'
                ? 'Evidence confirmed'
                : 'Evidence dismissed'}
          </summary>
          <p>
            {state.outcome === 'RESPONSE'
              ? 'Server confirmed mutation'
              : 'Existing server record reconciled'}
            {' · '}
            {state.record.id}
            {state.confirmedVersion !== null && ` · Resulting snapshot ${state.confirmedVersion}`}
            {state.record.resultingRevisionId &&
              ` · Verified revision ${state.record.resultingRevisionId}`}
          </p>
        </details>
      )}
      {state.record && !compact && (
        <p role="status">
          {state.outcome === 'RESPONSE'
            ? 'Server confirmed mutation'
            : 'Existing server record reconciled'}{' '}
          · {state.record.id} · {state.record.status}
          {state.confirmedVersion !== null &&
            ` · Resulting snapshot ${state.confirmedVersion}`}.{' '}
          {state.record.status === 'PENDING_REVIEW'
            ? 'Verified obligations have not changed. Pending material evidence blocks simulated selection.'
            : state.record.status === 'CONFIRMED'
              ? `New verified revision ${state.record.resultingRevisionId}. Refresh and reassess funding.`
              : 'The source is preserved and the verified obligation is unchanged.'}
        </p>
      )}
    </>
  );
}
export function evidenceForDisplay(
  id: string,
  items: EvidenceResponse[],
  confirmed: EvidenceResponse | null,
): EvidenceResponse | null {
  const current = items.find((e) => e.id === id);
  if (
    confirmed?.id === id &&
    (!current || (current.status === 'PENDING_REVIEW' && confirmed.status !== 'PENDING_REVIEW'))
  )
    return confirmed;
  return current ?? null;
}
export function Evidence({
  store,
  revision,
  blocked,
  onReassess,
}: {
  store: EvidenceStore;
  revision: number;
  blocked: boolean;
  onReassess: () => void;
}) {
  const mutation = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const [pages] = useState(() => createPageStore(fetchEvidence, (e: EvidenceResponse) => e.id));
  const history = useSyncExternalStore(pages.subscribe, pages.getSnapshot, pages.getSnapshot);
  const [portfolio, setPortfolio] = useState<PortfolioResponse | null>(null),
    [loadError, setLoadError] = useState<ApiError | null>(null),
    [refresh, setRefresh] = useState(0),
    [selected, setSelected] = useState('');
  const [draft, setDraft] = useState(emptyEvidenceDraft),
    [error, setError] = useState('');
  const [panel, setPanel] = useState<
    | { kind: 'SOURCE' }
    | { kind: 'REVIEW'; evidence: EvidenceResponse; portfolio: PortfolioResponse }
    | null
  >(null);
  const overview = useRef<HTMLElement>(null);
  const focusOverview = useRef(false);
  const manualEntry = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (!panel && focusOverview.current) {
      focusOverview.current = false;
      overview.current?.focus();
    }
  }, [panel]);
  useEffect(() => {
    const controller = new AbortController();
    setPortfolio(null);
    setLoadError(null);
    void pages.refresh();
    void boundedRead(fetchPortfolio, controller.signal)
      .then((p) => {
        if (!controller.signal.aborted) setPortfolio(p);
      })
      .catch((e) => {
        if (!controller.signal.aborted)
          setLoadError(e instanceof ApiError ? e : new ApiError('NETWORK_ERROR'));
      });
    return () => {
      controller.abort();
      pages.cancel();
    };
  }, [pages, revision, refresh]);
  useEffect(() => {
    if (mutation.record) setSelected(mutation.record.id);
  }, [mutation.record]);
  const selectedId =
    selected ||
    history.items.find((e) => e.status === 'PENDING_REVIEW')?.id ||
    history.items[0]?.id ||
    '';
  const selectedRecord = evidenceForDisplay(selectedId, history.items, mutation.record);
  function settle() {
    const outcome = store.getSnapshot();
    if (outcome.outcome === 'RESPONSE' && panel?.kind === 'SOURCE') setDraft(emptyEvidenceDraft());
    if (outcome.uncertain || outcome.outcome === 'RESPONSE') {
      focusOverview.current = true;
      setPanel(null);
    }
  }
  const disabled = blocked || mutation.busy || mutation.uncertain || !portfolio;
  const field = (
    name: keyof EvidenceDraft,
    label: string,
    maxLength: number,
    multiline = false,
  ) => (
    <label>
      {label}
      {multiline ? (
        <textarea
          value={draft[name]}
          maxLength={maxLength}
          onChange={(e) => setDraft({ ...draft, [name]: e.target.value })}
        />
      ) : (
        <input
          value={draft[name]}
          maxLength={maxLength}
          onChange={(e) => setDraft({ ...draft, [name]: e.target.value })}
        />
      )}
    </label>
  );
  return (
    <>
      <header className="fg-heading fg-evidence-header">
        <div>
          <p className="fg-eyebrow">SOURCE &amp; VERIFICATION</p>
          <h1>Evidence workspace</h1>
          <p>Compare reported information with verified obligations and review material changes.</p>
        </div>
        <button
          className="fg-button fg-primary"
          disabled={mutation.busy || mutation.uncertain}
          onClick={(event) => {
            event.currentTarget.focus();
            setError('');
            setPanel({ kind: 'SOURCE' });
          }}
        >
          Add source evidence
        </button>
      </header>
      <section
        className="fg-section fg-evidence-overview"
        ref={overview}
        tabIndex={-1}
        aria-label="Evidence overview"
      >
        {selectedRecord ? (
          <EvidenceRecord
            evidence={selectedRecord}
            portfolio={portfolio}
            action={
              <div className="fg-actions fg-evidence-actions">
                {selectedRecord.status === 'PENDING_REVIEW' ? (
                  <button
                    className="fg-button fg-primary"
                    disabled={disabled}
                    onClick={(event) => {
                      event.currentTarget.focus();
                      if (portfolio)
                        setPanel({ kind: 'REVIEW', evidence: selectedRecord, portfolio });
                    }}
                  >
                    Review evidence
                  </button>
                ) : selectedRecord.status === 'CONFIRMED' ? (
                  <button className="fg-button fg-primary" onClick={onReassess}>
                    Return to Funding decisions
                  </button>
                ) : null}
              </div>
            }
          />
        ) : (
          history.loaded &&
          (selectedId ? (
            <p role="status">The selected evidence is unavailable on this page.</p>
          ) : (
            <div className="fg-evidence-document">
              <h2>Ready to review new evidence</h2>
              <p>
                Add an original communication and record a reported observation for human
                verification.
              </p>
            </div>
          ))
        )}
      </section>
      {loadError && (
        <p role="alert">
          {loadError.code} {loadError.correlationId}
        </p>
      )}
      {!portfolio && !loadError && <p role="status">Loading current portfolio…</p>}
      {selectedRecord?.status === 'PENDING_REVIEW' && disabled && (
        <p className="fg-muted">
          Review requires current portfolio information and no unresolved mutation.
        </p>
      )}
      {panel?.kind === 'SOURCE' && (
        <EvidenceDialog title="Add source evidence" onClose={() => setPanel(null)}>
          <div className="fg-evidence-compose">
            {error && <FormAlert message={error} />}
            {mutation.error && <MutationError error={mutation.error} />}
            <fieldset disabled={disabled}>
              <legend>
                Record the original communication, then choose how to capture reported facts.
              </legend>
              {mutation.rejectedExtraction && (
                <button
                  type="button"
                  className="fg-button"
                  onClick={() => {
                    const source = mutation.rejectedExtraction;
                    if (!source) return;
                    setDraft({
                      ...emptyEvidenceDraft(),
                      sourceType: source.sourceType,
                      sourceReference: source.sourceReference,
                      observedAt: source.observedAt,
                      originalText: source.originalText,
                    });
                    setError('');
                    if (manualEntry.current) {
                      manualEntry.current.open = true;
                      manualEntry.current.querySelector('summary')?.focus();
                    }
                  }}
                >
                  Use preserved source for manual entry
                </button>
              )}
              <div className="fg-evidence-grid">
                <section className="fg-evidence-document">
                  <h3>Original source</h3>
                  <label>
                    Source type
                    <select
                      value={draft.sourceType}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          sourceType: e.target.value as EvidenceDraft['sourceType'],
                        })
                      }
                    >
                      <option value="MANUAL_NOTE">Manual note</option>
                      <option value="SUPPLIER_EMAIL">Supplier email</option>
                      <option value="INVOICE">Invoice</option>
                    </select>
                  </label>
                  {field('sourceReference', 'Source reference', 500)}
                  {field('originalText', 'Original source text', 32000, true)}
                  {field('observedAt', 'Observation timestamp (ISO 8601 with timezone)', 40)}
                </section>
                <section className="fg-evidence-document">
                  <h3 className="fg-ai-heading">
                    <AiSparkle />
                    AI-assisted extraction
                  </h3>
                  <button
                    className="fg-button fg-ai-action"
                    type="button"
                    disabled={!portfolio?.extractionMode || portfolio.extractionMode === 'DISABLED'}
                    aria-describedby="fg-extraction-availability"
                    onClick={() => {
                      if (
                        !portfolio ||
                        !portfolio.extractionMode ||
                        portfolio.extractionMode === 'DISABLED'
                      )
                        return;
                      try {
                        const request = extractionRequestSchema.parse({
                          expectedProvider: portfolio.extractionMode,
                          expectedSnapshotVersion: portfolio.snapshot.version,
                          originalText: draft.originalText,
                          sourceReference: draft.sourceReference,
                          sourceType: draft.sourceType,
                          observedAt: draft.observedAt,
                        });
                        setError('');
                        void store.dispatch({ kind: 'EXTRACT', request }).then((started) => {
                          if (started) settle();
                        });
                      } catch (e) {
                        setError(formError(e));
                      }
                    }}
                  >
                    <AiSparkle />
                    {portfolio?.extractionMode === 'MOCK'
                      ? 'Extract with offline mock'
                      : 'Extract with AI'}
                  </button>
                  <small id="fg-extraction-availability">
                    {portfolio?.extractionMode === 'MOCK'
                      ? 'Offline fixture only. Extraction creates pending evidence for human review.'
                      : portfolio?.extractionMode === 'BEDROCK'
                        ? 'Extraction creates pending evidence for human review.'
                        : 'Extraction disabled. Manual submission is available.'}
                  </small>
                </section>
                <details ref={manualEntry} className="fg-evidence-document">
                  <summary>Enter a manual observation</summary>
                  <form
                    onSubmit={(event) => {
                      event.preventDefault();
                      if (!portfolio) return;
                      try {
                        const request = evidenceInput(draft, portfolio);
                        setError('');
                        void store.dispatch({ kind: 'SUBMIT', request }).then((started) => {
                          if (started) settle();
                        });
                      } catch (e) {
                        setError(formError(e));
                      }
                    }}
                  >
                    <p>Record the reported facts for verification.</p>
                    <label>
                      Candidate obligation
                      <select
                        value={draft.candidateObligationId}
                        onChange={(e) =>
                          setDraft({ ...draft, candidateObligationId: e.target.value })
                        }
                      >
                        <option value="">Unresolved match</option>
                        {portfolio?.snapshot.obligations.map((o) => (
                          <option key={o.id} value={o.id}>
                            {accountLabel(portfolio.snapshot.businessId, o.fundingAccountId)} ·{' '}
                            {o.id}
                          </option>
                        ))}
                      </select>
                    </label>
                    <small>
                      Compared revision:{' '}
                      {portfolio?.obligationRevisions.find(
                        (r) => r.obligationId === draft.candidateObligationId,
                      )?.currentRevisionId ?? 'None — unresolved'}
                    </small>
                    {field('amount', 'Observed amount (blank = unknown; zero allowed)', 20)}
                    <label>
                      Amount meaning
                      <select
                        value={draft.amountMeaning}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            amountMeaning: e.target.value as EvidenceDraft['amountMeaning'],
                          })
                        }
                      >
                        {[
                          'UNKNOWN',
                          'OUTSTANDING_BALANCE',
                          'INVOICE_TOTAL',
                          'CHANGE',
                          'PAYMENT',
                        ].map((m) => (
                          <option key={m} value={m}>
                            {m.replaceAll('_', ' ')}
                          </option>
                        ))}
                      </select>
                    </label>
                    {field('currency', 'Reported currency (three letters or blank = unknown)', 3)}
                    {field('dueDate', 'Reported due date (YYYY-MM-DD or blank = unknown)', 10)}
                    {field('excerpt', 'Exact source excerpt (blank = none)', 4000, true)}
                    {field('ambiguities', 'Ambiguities (one per line; up to 20)', 6019, true)}
                    <p className="fg-muted">
                      No conversion of totals, payments or changes into an outstanding balance is
                      inferred.
                    </p>
                    <button className="fg-button fg-primary" type="submit">
                      Submit pending evidence
                    </button>
                  </form>
                </details>
              </div>
            </fieldset>
            {mutation.busy && <p role="status">Evidence request in progress…</p>}
            {disabled && !mutation.busy && (
              <p role="status">
                Submission requires current portfolio information and no unresolved mutation.
              </p>
            )}
          </div>
        </EvidenceDialog>
      )}
      {panel?.kind === 'REVIEW' && (
        <EvidenceDialog title="Review evidence" onClose={() => setPanel(null)}>
          <details className="fg-evidence-review-reference" open>
            <summary>Original communication and reported facts</summary>
            <p>
              {panel.evidence.sourceReference} ·{' '}
              <time dateTime={panel.evidence.observedAt}>
                {timestampLabel(panel.evidence.observedAt)}
              </time>
            </p>
            <pre className="fg-source-text" tabIndex={0}>
              {panel.evidence.originalText}
            </pre>
            {panel.evidence.observation.excerpt && (
              <p>Supporting excerpt · {panel.evidence.observation.excerpt}</p>
            )}
            <p>Reported due date · {dateLabel(panel.evidence.observation.dueDate)}</p>
          </details>
          <ReportedCandidates evidence={panel.evidence} />
          <ReviewForm
            evidence={panel.evidence}
            portfolio={panel.portfolio}
            store={store}
            disabled={disabled || portfolio?.snapshot.version !== panel.portfolio.snapshot.version}
            onSettled={settle}
          />
          {portfolio && portfolio.snapshot.version !== panel.portfolio.snapshot.version && (
            <p role="alert">
              The financial snapshot changed. Close this review and reopen against current facts.
            </p>
          )}
          {mutation.busy && <p role="status">Evidence review in progress…</p>}
          {mutation.error && <MutationError error={mutation.error} />}
        </EvidenceDialog>
      )}
      <section className="fg-section">
        <div className="fg-section-heading">
          <h2>Evidence history</h2>
          <button
            className="fg-button"
            disabled={mutation.busy}
            onClick={() => {
              setRefresh((n) => n + 1);
              setError('');
            }}
          >
            Refresh current information
          </button>
        </div>
        {history.error && (
          <p role="alert">
            {history.error.code} {history.error.correlationId}
          </p>
        )}
        {history.busy && <p role="status">Loading evidence history…</p>}
        {history.loaded && !history.items.length && <p>No evidence recorded.</p>}
        <div className="fg-evidence-list">
          {history.items.map((e) => (
            <button
              className="fg-button"
              key={e.id}
              aria-pressed={e.id === selectedId}
              onClick={() => {
                setSelected(e.id);
                overview.current?.focus();
              }}
            >
              {e.sourceReference}
              <small>
                {e.status.replaceAll('_', ' ').toLowerCase()} ·{' '}
                <time dateTime={e.recordedAt}>{timestampLabel(e.recordedAt)}</time>
              </small>
            </button>
          ))}
        </div>
        {history.next && (
          <button className="fg-button" disabled={history.busy} onClick={() => void pages.more()}>
            Load more evidence
          </button>
        )}
      </section>
    </>
  );
}
export function ReviewForm({
  evidence,
  portfolio,
  store,
  disabled,
  onSettled,
}: {
  evidence: EvidenceResponse;
  portfolio: PortfolioResponse;
  store: EvidenceStore;
  disabled: boolean;
  onSettled?: () => void;
}) {
  const [draft, setDraft] = useState<ReviewDraft>({
      obligationId: '',
      amount: '',
      dueDate: '',
      reason: '',
      verified: false,
    }),
    [error, setError] = useState('');
  const target = portfolio.snapshot.obligations.find((o) => o.id === draft.obligationId),
    current = portfolio.obligationRevisions.find((r) => r.obligationId === draft.obligationId);
  const staleCompared =
    evidence.comparedRevisionId !== null &&
    evidence.comparedRevisionId !==
      portfolio.obligationRevisions.find((r) => r.obligationId === evidence.matchedObligationId)
        ?.currentRevisionId;
  function dispatch(action: 'CONFIRM' | 'DISMISS') {
    try {
      const request = reviewInput(action, draft, evidence, portfolio);
      setError('');
      void store.dispatch({ kind: 'REVIEW', id: evidence.id, request }).then((started) => {
        if (started) onSettled?.();
      });
    } catch (e) {
      setError(formError(e));
    }
  }
  return (
    <section className="fg-evidence-document">
      <h3>Explicit human review</h3>
      <p>
        Captured snapshot {portfolio.snapshot.version}. Select the target and enter the verified
        values independently.
      </p>
      {staleCompared && (
        <p role="alert" className="fg-notice">
          Compared revision is no longer current. Confirmation is blocked by the existing backend
          guard. Dismiss with a reason or submit new evidence against current facts.
        </p>
      )}
      <fieldset disabled={disabled}>
        <legend>
          Verify an outstanding USD balance; observation values are not adopted automatically
        </legend>
        <label>
          Target open obligation
          <select
            value={draft.obligationId}
            onChange={(e) =>
              setDraft({
                ...draft,
                obligationId: e.target.value,
                amount: '',
                dueDate: '',
                verified: false,
              })
            }
          >
            <option value="">Choose existing open obligation</option>
            {portfolio.snapshot.obligations
              .filter(
                (o) =>
                  o.status === 'OPEN' &&
                  (!evidence.matchedObligationId || o.id === evidence.matchedObligationId),
              )
              .map((o) => (
                <option key={o.id} value={o.id}>
                  {accountLabel(portfolio.snapshot.businessId, o.fundingAccountId)} · {o.id}
                </option>
              ))}
          </select>
        </label>
        {target && (
          <p>
            Current verified {usd(target.outstandingAmountCents)} · {dateLabel(target.dueDate)} ·
            Current revision {current?.currentRevisionId}. Mandatory status{' '}
            {target.mandatory ? 'Yes' : 'No'} will be preserved.
          </p>
        )}
        <label>
          Verified outstanding amount (USD)
          <input
            inputMode="decimal"
            value={draft.amount}
            onChange={(e) => setDraft({ ...draft, amount: e.target.value, verified: false })}
          />
        </label>
        <label>
          Verified due date (YYYY-MM-DD)
          <input
            value={draft.dueDate}
            maxLength={10}
            onChange={(e) => setDraft({ ...draft, dueDate: e.target.value, verified: false })}
          />
        </label>
        <label>
          Required review reason
          <textarea
            maxLength={2000}
            value={draft.reason}
            onChange={(e) => setDraft({ ...draft, reason: e.target.value, verified: false })}
          />
        </label>
        <label className="fg-check">
          <input
            type="checkbox"
            checked={draft.verified}
            onChange={(e) => setDraft({ ...draft, verified: e.target.checked })}
          />
          I explicitly verified this target, outstanding USD amount and due date.
        </label>
        <div className="fg-actions">
          <button className="fg-button" type="button" onClick={() => dispatch('DISMISS')}>
            Dismiss and preserve source
          </button>
          <button
            className="fg-button fg-primary"
            type="button"
            disabled={!draft.verified || staleCompared}
            onClick={() => dispatch('CONFIRM')}
          >
            Confirm verified correction
          </button>
        </div>
      </fieldset>
      {error && <FormAlert message={error} />}
    </section>
  );
}
