import type { EvidenceResponse, PortfolioResponse } from '@funding-guard/contracts';
import type { ReactNode } from 'react';
import { accountLabel, dateLabel, timestampLabel, usd } from '../portfolio/format';
import { Badge } from '../portfolio/Portfolio';

function matchedObligation(evidence: EvidenceResponse, portfolio: PortfolioResponse | null) {
  const id =
    evidence.humanCorrections?.action === 'CONFIRM'
      ? evidence.humanCorrections.correction.obligationId
      : evidence.matchedObligationId;
  return portfolio?.snapshot.obligations.find((obligation) => obligation.id === id);
}

export function outstandingDifference(
  evidence: EvidenceResponse,
  portfolio: PortfolioResponse | null,
) {
  const observation = evidence.observation;
  const obligation = matchedObligation(evidence, portfolio);
  if (
    !obligation ||
    evidence.matchedObligationId !== obligation.id ||
    observation.candidateObligationId !== obligation.id ||
    observation.amountMeaning !== 'OUTSTANDING_BALANCE' ||
    observation.currency !== obligation.currency ||
    observation.amountCents === null ||
    (evidence.extraction && evidence.extraction.metadata.outcome !== 'EXTRACTED')
  )
    return null;
  const difference = observation.amountCents - obligation.outstandingAmountCents;
  return Number.isSafeInteger(difference) ? difference : null;
}

const words = (code: string) => code.replaceAll('_', ' ').toLowerCase();
const outcomes = {
  EXTRACTED: 'Observation extracted',
  NEEDS_RESOLUTION: 'Extraction needs resolution',
  INVALID_OUTPUT: 'Extraction output rejected',
  OUTPUT_LIMIT: 'Extraction exceeded its output limit',
  TIMEOUT: 'Extraction timed out',
  THROTTLED: 'Extraction was throttled',
  UNAVAILABLE: 'Extraction provider unavailable',
  CONTEXT_LIMIT: 'Source exceeded the extraction limit',
} as const;

export function EvidenceRecord({
  evidence: e,
  portfolio: p,
  action,
}: {
  evidence: EvidenceResponse;
  portfolio: PortfolioResponse | null;
  action?: ReactNode;
}) {
  const obligation = matchedObligation(e, p);
  const difference = outstandingDifference(e, p);
  const metadata = e.extraction?.metadata;
  const { observation } = e;
  const pending = e.status === 'PENDING_REVIEW';
  return (
    <>
      <article className="fg-evidence-brief">
        <div className="fg-section-heading">
          <div>
            <p className="fg-evidence-label">
              {words(e.sourceType)}
              {obligation &&
                p &&
                ` · ${accountLabel(p.snapshot.businessId, obligation.fundingAccountId)}`}
            </p>
            <h2>{e.sourceReference}</h2>
          </div>
          <Badge risk={pending && e.material}>
            {pending
              ? 'Human review required'
              : e.status === 'CONFIRMED'
                ? 'Confirmed'
                : 'Dismissed · preserved'}
          </Badge>
        </div>
        <dl className="fg-evidence-comparison">
          <div>
            <dt>Current verified facts</dt>
            <dd>
              <strong>
                {obligation
                  ? usd(obligation.outstandingAmountCents)
                  : p
                    ? 'No current match'
                    : 'Unavailable'}
              </strong>
            </dd>
            {obligation && <dd>Outstanding USD · Due {dateLabel(obligation.dueDate)}</dd>}
          </div>
          <div>
            <dt>{metadata ? 'Reported observation' : 'Manual observation'}</dt>
            <dd>
              <strong>
                {observation.amountCents === null
                  ? 'Unresolved'
                  : observation.currency === 'USD'
                    ? usd(observation.amountCents)
                    : `${observation.amountCents} cents`}
              </strong>
            </dd>
            <dd>
              {words(observation.amountMeaning)} · {observation.currency ?? 'Currency unknown'}
            </dd>
          </div>
          {difference !== null && (
            <div className="fg-evidence-difference">
              <dt>Reported difference</dt>
              <dd>
                <strong>
                  {difference > 0 && '+'}
                  {usd(difference)}
                </strong>
              </dd>
              <dd>Against current verified balance</dd>
            </div>
          )}
        </dl>
      </article>
      <div className="fg-evidence-grid fg-evidence-summary">
        <article className="fg-evidence-document">
          <h3>Original communication</h3>
          <p className="fg-muted">
            Observed <time dateTime={e.observedAt}>{timestampLabel(e.observedAt)}</time>
          </p>
          <pre tabIndex={0} className="fg-source-text">
            {e.originalText}
          </pre>
          <p>
            {metadata
              ? `${outcomes[metadata.outcome]} · ${metadata.origin === 'MOCK' ? 'Offline mock provider' : 'Amazon Bedrock'}`
              : 'Manual observation'}
          </p>
          {(!metadata || metadata.outcome === 'EXTRACTED') && (
            <p className="fg-muted">Reported due date · {dateLabel(observation.dueDate)}</p>
          )}
          {!!observation.ambiguities.length && <p>{observation.ambiguities.join(' · ')}</p>}
        </article>
        <article className="fg-evidence-document">
          <h3>
            {pending
              ? 'Verify the financial update'
              : e.status === 'CONFIRMED'
                ? 'Verified correction recorded'
                : 'Evidence dismissed, source preserved'}
          </h3>
          <p>
            {e.material ? 'Material evidence' : 'Nonmaterial evidence'}
            {p && ` · Current snapshot ${p.snapshot.version}`}
          </p>
          {pending ? (
            <>
              <p>Check the original communication and enter verified facts independently.</p>
              {e.material && (
                <p className="fg-evidence-caution fg-material-warning">
                  Simulated selection is blocked while material evidence awaits review.
                </p>
              )}
            </>
          ) : (
            <>
              {e.humanCorrections?.action === 'CONFIRM' && (
                <p>
                  Human-verified {usd(e.humanCorrections.correction.outstandingAmountCents)}{' '}
                  outstanding USD · {dateLabel(e.humanCorrections.correction.dueDate)}
                </p>
              )}
              {e.resultingRevisionId && <p>Verified revision {e.resultingRevisionId}</p>}
              <p>{e.reviewReason}</p>
              {e.status === 'CONFIRMED' ? (
                <p className="fg-evidence-caution">
                  Reassess explicitly in Funding decisions. Saved assessments retain their original
                  snapshot.
                </p>
              ) : (
                <p>The verified obligation was unchanged by dismissal.</p>
              )}
            </>
          )}
          {action}
        </article>
      </div>
      <ReportedCandidates evidence={e} />
      <EvidenceProvenance evidence={e} portfolio={p} />
    </>
  );
}

function ProvenanceField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function EvidenceProvenance({
  evidence,
  portfolio,
}: {
  evidence: EvidenceResponse;
  portfolio: PortfolioResponse | null;
}) {
  const metadata = evidence.extraction?.metadata;
  const rawOutput = evidence.extraction?.rawOutput;
  const context = metadata?.contextRecovery;
  const transport = metadata?.transport;
  const obligation = matchedObligation(evidence, portfolio);
  const currentRevision = portfolio?.obligationRevisions.find(
    ({ obligationId }) => obligationId === obligation?.id,
  );
  const review = evidence.humanCorrections;
  const status =
    evidence.status === 'PENDING_REVIEW'
      ? 'Pending human review'
      : evidence.status === 'CONFIRMED'
        ? 'Confirmed'
        : 'Dismissed';
  return (
    <details className="fg-evidence-disclosure">
      <summary>Source provenance and review details</summary>
      <div className="fg-evidence-provenance">
        <section aria-label="Extraction details">
          <h3>Extraction details</h3>
          {metadata ? (
            <dl>
              <ProvenanceField label="Stored provider origin">
                {metadata.origin === 'MOCK' ? 'Offline mock' : 'Amazon Bedrock'}
              </ProvenanceField>
              <ProvenanceField label="Extraction outcome">
                {outcomes[metadata.outcome]}
              </ProvenanceField>
              <ProvenanceField label="Configured model or inference profile">
                <code>{metadata.configuredProfile ?? 'Unavailable'}</code>
              </ProvenanceField>
              <ProvenanceField label="Provider-reported serving model">
                {metadata.model ? <code>{metadata.model}</code> : 'Unavailable'}
              </ProvenanceField>
              <ProvenanceField label="Extraction duration">{metadata.latencyMs} ms</ProvenanceField>
              <ProvenanceField label="Input tokens">
                {metadata.inputTokens ?? 'Unavailable'}
              </ProvenanceField>
              <ProvenanceField label="Output tokens">
                {metadata.outputTokens ?? 'Unavailable'}
              </ProvenanceField>
            </dl>
          ) : (
            <p>Manual observation. No extraction metadata recorded.</p>
          )}
        </section>
        <section aria-label="Human verification details">
          <h3>Human verification details</h3>
          <dl>
            <ProvenanceField label="Review status">{status}</ProvenanceField>
            <ProvenanceField label="Review reason">
              {evidence.reviewReason ?? 'Pending review'}
            </ProvenanceField>
            {evidence.reviewedAt && (
              <ProvenanceField label="Reviewed">
                <time dateTime={evidence.reviewedAt}>{timestampLabel(evidence.reviewedAt)}</time>
              </ProvenanceField>
            )}
            {review?.action === 'CONFIRM' && (
              <>
                <ProvenanceField label="Verified obligation">
                  <code>{review.correction.obligationId}</code>
                </ProvenanceField>
                <ProvenanceField label="Verified outstanding balance">
                  {usd(review.correction.outstandingAmountCents)} {review.correction.currency}
                </ProvenanceField>
                <ProvenanceField label="Verified due date">
                  {dateLabel(review.correction.dueDate)}
                </ProvenanceField>
              </>
            )}
            <ProvenanceField label="Resulting revision">
              <code>{evidence.resultingRevisionId ?? 'None'}</code>
            </ProvenanceField>
          </dl>
        </section>
        <section className="fg-provenance-audit" aria-label="Technical audit trail">
          <h3>Technical audit trail</h3>
          <dl>
            <ProvenanceField label="Evidence ID">
              <code>{evidence.id}</code>
            </ProvenanceField>
            <ProvenanceField label="Recorded timestamp">
              <time dateTime={evidence.recordedAt}>{evidence.recordedAt}</time>
            </ProvenanceField>
            <ProvenanceField label="Original observed timestamp">
              <time dateTime={evidence.observedAt}>{evidence.observedAt}</time>
            </ProvenanceField>
            {evidence.reviewedAt && (
              <ProvenanceField label="Original review timestamp">
                <time dateTime={evidence.reviewedAt}>{evidence.reviewedAt}</time>
              </ProvenanceField>
            )}
            <ProvenanceField label="Matched obligation">
              <code>{evidence.matchedObligationId ?? 'Unavailable'}</code>
            </ProvenanceField>
            <ProvenanceField label="Compared revision">
              <code>{evidence.comparedRevisionId ?? 'Unavailable'}</code>
            </ProvenanceField>
            <ProvenanceField label="Current revision">
              <code>{currentRevision?.currentRevisionId ?? 'Unavailable'}</code>
            </ProvenanceField>
            {obligation && (
              <ProvenanceField label="Mandatory obligation">
                {obligation.mandatory ? 'Yes' : 'No'}
              </ProvenanceField>
            )}
            {review && (
              <ProvenanceField label="Review snapshot">
                {review.expectedSnapshotVersion}
              </ProvenanceField>
            )}
            {metadata && (
              <>
                <ProvenanceField label="Prompt version">
                  <code>{metadata.promptVersion}</code>
                </ProvenanceField>
                <ProvenanceField label="Schema version">
                  <code>{metadata.schemaVersion}</code>
                </ProvenanceField>
                <ProvenanceField label="Extraction snapshot">
                  {metadata.expectedSnapshotVersion}
                </ProvenanceField>
                <ProvenanceField label="Extraction started">
                  <time dateTime={metadata.startedAt}>{metadata.startedAt}</time>
                </ProvenanceField>
                <ProvenanceField label="Extraction finished">
                  <time dateTime={metadata.finishedAt}>{metadata.finishedAt}</time>
                </ProvenanceField>
              </>
            )}
            {transport && (
              <>
                <ProvenanceField label="Provider stop reason">
                  <code>{transport.stopReason ?? 'Unavailable'}</code>
                </ProvenanceField>
                <ProvenanceField label="Service latency">
                  {transport.latencyMs === null ? 'Unavailable' : `${transport.latencyMs} ms`}
                </ProvenanceField>
                <ProvenanceField label="Preflight token count">
                  {transport.preflightTokens ?? 'Unavailable'}
                </ProvenanceField>
                {'preflightMethod' in transport && (
                  <>
                    <ProvenanceField label="Preflight method">
                      <code>{transport.preflightMethod}</code>
                    </ProvenanceField>
                    <ProvenanceField label="Request bytes">
                      {transport.requestBytes}
                    </ProvenanceField>
                  </>
                )}
              </>
            )}
            {context && (
              <ProvenanceField label="Context recovery attribution">
                <code>{context.version}</code> · Obligation <code>{context.obligationId}</code> ·
                Candidate {context.candidateIndex + 1} · UTF-16 offsets [{context.start},{' '}
                {context.end})
              </ProvenanceField>
            )}
            <ProvenanceField label="Original excerpt">
              {evidence.observation.excerpt ?? 'None supplied'}
            </ProvenanceField>
            {metadata && (
              <ProvenanceField label="Validation findings">
                {metadata.findings.length > 0 ? (
                  <ul>
                    {metadata.findings.map((finding, i) => (
                      <li key={i}>
                        <code>{finding}</code>
                      </li>
                    ))}
                  </ul>
                ) : (
                  'None recorded'
                )}
              </ProvenanceField>
            )}
          </dl>
          {rawOutput != null && (
            <details>
              <summary>Original provider output</summary>
              <pre tabIndex={0} className="fg-source-text">
                {rawOutput}
              </pre>
            </details>
          )}
        </section>
      </div>
    </details>
  );
}

export function ReportedCandidates({ evidence }: { evidence: EvidenceResponse }) {
  const metadata = evidence.extraction?.metadata;
  const context = metadata?.contextRecovery;
  const candidates = metadata?.validated?.candidates ?? [];
  if (!candidates.length) return null;
  return (
    <details
      className="fg-evidence-disclosure"
      open={metadata?.outcome === 'NEEDS_RESOLUTION' ? true : undefined}
    >
      <summary>Reported candidates ({candidates.length})</summary>
      <div className="fg-evidence-grid">
        {candidates.map((candidate, i) => (
          <article className="fg-evidence-document" key={i}>
            <h3>{words(candidate.amountMeaning)}</h3>
            <p>
              <strong>{candidate.reportedAmountText ?? 'Amount unknown'}</strong> ·{' '}
              {candidate.currency ?? 'Currency unknown'}
            </p>
            <p>
              {candidate.candidateObligationId ?? 'Unresolved obligation'} ·{' '}
              {dateLabel(candidate.dueDate)}
            </p>
            {candidate.candidateProjectId && <p>Project {candidate.candidateProjectId}</p>}
            {!!candidate.missingFields.length && (
              <p>Missing fields · {candidate.missingFields.join(', ')}</p>
            )}
            {!!candidate.ambiguities.length && (
              <p>Ambiguities · {candidate.ambiguities.join(' · ')}</p>
            )}
            {candidate.spans.map((span, j) => (
              <blockquote key={j}>
                <strong>
                  {context?.candidateIndex === i &&
                  context.start === span.start &&
                  context.end === span.end
                    ? 'Application-attached source context. '
                    : metadata?.origin === 'BEDROCK'
                      ? 'Provider excerpt. '
                      : 'Supporting excerpt. '}
                </strong>
                {span.text}{' '}
                <small>
                  [{span.start}, {span.end})
                </small>
              </blockquote>
            ))}
          </article>
        ))}
      </div>
      {!!metadata?.validated?.ambiguities.length && (
        <p>{metadata.validated.ambiguities.join(' · ')}</p>
      )}
    </details>
  );
}
