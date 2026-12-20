import { hostedLiveDeadlines } from '@funding-guard/contracts';
import { workspaceLifetime } from '../api/workspace-session';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type {
  IntelligenceResponse,
  NarrativeResponse,
  SavedDecision,
} from '@funding-guard/contracts';
import { AiSparkle } from '../AiSparkle';
import { comparisonOptions, fetchNarrative } from '../api/intelligence';
import { accountLabel, usd } from '../portfolio/format';
import { statusLabel, TransferList } from './Assessment';
import { createIntelligenceRequest } from './intelligence-request';

type Facts = IntelligenceResponse['facts'];
type Plan = Facts['proposal'];
type Exposure = NonNullable<Extract<Plan, { valid: true }>['postTransferExposure']>;
const staleCodes = ['STALE_DECISION', 'STALE_SNAPSHOT', 'INCOMPATIBLE_DECISION'];
const fallbackLabels = {
  PROVIDER_DISABLED: 'Uses the saved financial evaluation.',
  PROVIDER_BUSY: 'The explanation provider is busy. Showing the saved financial analysis.',
  INPUT_LIMIT:
    'The decision exceeded the provider input limit. Showing the saved financial analysis.',
  INVALID_OUTPUT:
    'The provider’s ordering could not be validated. Showing the saved financial analysis.',
  PROVIDER_TIMEOUT: 'The explanation provider timed out. Showing the saved financial analysis.',
  PROVIDER_QUOTA: 'AI allowance exhausted. Showing the rule-based explanation.',
  PROVIDER_PREVIOUS_ATTEMPT:
    'This explanation was previously requested. Showing the rule-based explanation.',
  PROVIDER_UNAVAILABLE:
    'The explanation provider is unavailable. Showing the saved financial analysis.',
};

const compactOrigins = {
  MOCK: 'Offline mock intelligence',
  BEDROCK: 'Bedrock-prioritized intelligence',
  RULE_BASED: 'Rule-based analysis',
  DISABLED: 'AI disabled · Rule-based analysis',
  FALLBACK: 'Deterministic fallback',
} as const;

function compactOrigin(response: IntelligenceResponse | NarrativeResponse) {
  if (response.origin !== 'DETERMINISTIC') return response.origin;
  if (response.fallbackReason === 'PROVIDER_DISABLED') return 'DISABLED';
  return response.fallbackReason ? 'FALLBACK' : 'RULE_BASED';
}

export function IntelligencePanel({
  decision,
  currentVersion,
  invalidated = false,
  compact = false,
  comparisonPlanId,
  onStale,
}: {
  decision: SavedDecision;
  currentVersion: number | null;
  invalidated?: boolean;
  compact?: boolean;
  comparisonPlanId?: string | null;
  onStale?: ((id: string, version: number) => void) | undefined;
}) {
  const options = comparisonOptions(decision);
  const [chosen, setChosen] = useState('');
  const comparison =
    comparisonPlanId === undefined
      ? (options.find((option) => option.id === chosen)?.id ?? options[0]?.id ?? null)
      : comparisonPlanId;
  const stale =
    invalidated || (currentVersion !== null && currentVersion > decision.snapshotVersion);
  return (
    <section
      className={
        compact ? 'fg-intelligence fg-intelligence-compact' : 'fg-decision-options fg-intelligence'
      }
      aria-labelledby="fg-intelligence-title"
    >
      <div className="fg-section-heading">
        <h2 id="fg-intelligence-title" className={compact ? 'fg-ai-heading' : undefined}>
          {compact && <AiSparkle />}
          {compact ? 'Decision intelligence' : 'Financial intelligence'}
        </h2>
      </div>
      {stale ? (
        <p role="alert">
          The saved decision is stale or incompatible. Evaluate again to explain the current
          snapshot.
        </p>
      ) : (
        <>
          {comparisonPlanId === undefined && options.length > 1 && (
            <label className="fg-target">
              Comparison plan
              <select value={comparison ?? ''} onChange={(e) => setChosen(e.target.value)}>
                {options.map(({ id, rank }) => (
                  <option key={id} value={id}>
                    {rank === 1 ? 'Top-ranked alternative' : `Alternative ${rank}`}
                  </option>
                ))}
              </select>
            </label>
          )}
          <IntelligenceRequest
            key={JSON.stringify([decision.id, decision.snapshotVersion, comparison])}
            decision={decision}
            comparison={comparison}
            compact={compact}
            onStale={onStale}
          />
        </>
      )}
    </section>
  );
}

function IntelligenceRequest({
  decision,
  comparison,
  compact,
  onStale,
}: {
  decision: SavedDecision;
  comparison: string | null;
  compact: boolean;
  onStale: ((id: string, version: number) => void) | undefined;
}) {
  const hostedLive = useRef(Boolean(workspaceLifetime()));
  const [request] = useState(() =>
    createIntelligenceRequest(
      (signal) => fetchNarrative(decision, comparison, 'EXPLAIN', signal),
      () => (hostedLive.current ? hostedLiveDeadlines.browser : 35_000),
    ),
  );
  const [baseline] = useState(() =>
    createIntelligenceRequest((signal) =>
      fetchNarrative(decision, comparison, 'BASELINE', signal, undefined, (headers) => {
        hostedLive.current = headers.get('X-Funding-Guard-Inference') === 'hosted-live';
      }),
    ),
  );
  const state = useSyncExternalStore(request.subscribe, request.getSnapshot, request.getSnapshot);
  const initial = useSyncExternalStore(
    baseline.subscribe,
    baseline.getSnapshot,
    baseline.getSnapshot,
  );
  useEffect(() => {
    void baseline.request();
    return () => {
      baseline.cancel();
      request.cancel();
    };
  }, [baseline, request]);
  const stale =
    (state.phase === 'error' && staleCodes.includes(state.error.code)) ||
    (initial.phase === 'error' && staleCodes.includes(initial.error.code));
  const definitiveStale = [state, initial].some(
    (result) =>
      result.phase === 'error' &&
      result.error.status === 409 &&
      staleCodes.includes(result.error.code),
  );
  useEffect(() => {
    if (definitiveStale) onStale?.(decision.id, decision.snapshotVersion);
  }, [definitiveStale, onStale, decision.id, decision.snapshotVersion]);
  const visible =
    state.phase === 'ready' ? state.response : initial.phase === 'ready' ? initial.response : null;
  return (
    <>
      {state.phase === 'idle' && !visible && !stale && !compact && (
        <p className="fg-muted">Explain the saved funding result and downstream risks.</p>
      )}
      {state.phase !== 'ready' && !stale && (
        <button
          type="button"
          className={compact ? 'fg-button fg-ai-action' : 'fg-button'}
          disabled={state.phase === 'loading'}
          aria-describedby={compact ? 'fg-intelligence-trust' : undefined}
          onClick={() => void request.request()}
        >
          {compact && <AiSparkle />}
          {compact
            ? state.phase === 'loading'
              ? 'Preparing explanation…'
              : state.phase === 'error'
                ? 'Retry AI explanation'
                : 'Explain with AI'
            : state.phase === 'error'
              ? 'Retry financial explanation'
              : 'Explain this decision'}
        </button>
      )}
      {(state.phase === 'loading' || (!visible && initial.phase === 'loading')) && (
        <p role="status" className={compact ? 'fg-ai-loading' : undefined}>
          {state.phase === 'loading'
            ? compact
              ? 'Requesting AI prioritization…'
              : 'Preparing financial explanation…'
            : compact
              ? 'Loading rule-based analysis…'
              : 'Preparing deterministic narrative…'}
        </p>
      )}
      {initial.phase === 'error' && state.phase === 'idle' && (
        <div role="alert" className="fg-notice">
          <p>
            {stale
              ? 'This saved decision is stale or incompatible. Evaluate again for a current explanation.'
              : 'The deterministic narrative could not be loaded. The saved decision assessment is still available.'}
          </p>
          {initial.error.correlationId && <small>Reference {initial.error.correlationId}</small>}
        </div>
      )}
      {state.phase === 'error' && (
        <div className="fg-notice" role="alert">
          <p>
            {stale
              ? 'This saved decision is stale or incompatible. Evaluate again for a current explanation.'
              : state.error.code === 'INVALID_RESPONSE'
                ? 'The financial explanation did not match this saved decision or could not be validated.'
                : 'The financial explanation is unavailable. You can still review the decision assessment and funding options.'}
          </p>
          {state.error.correlationId && <small>Reference {state.error.correlationId}</small>}
        </div>
      )}
      {!stale && visible && (
        <IntelligenceContent decision={decision} response={visible} compact={compact} />
      )}
      {compact && !stale && !visible && <IntelligenceTrust />}
    </>
  );
}

function IntelligenceTrust() {
  return (
    <small id="fg-intelligence-trust" className="fg-ai-trust">
      AI prioritizes validated findings. Calculations and selection rules are deterministic.
    </small>
  );
}

function ComparisonPlan({
  plan,
  title,
  target,
  decision,
  funding,
}: {
  plan: Plan;
  title: string;
  target: string | null;
  decision: SavedDecision;
  funding?: NonNullable<Facts['comparison']>;
}) {
  const name = (id: string) => accountLabel(decision.inputs.snapshot.businessId, id);
  const before = plan.valid
    ? plan.baseline.accounts.find((row) => row.accountId === target)
    : undefined;
  const after = plan.valid
    ? plan.postTransfer?.accounts.find((row) => row.accountId === target)
    : undefined;
  return (
    <section className="fg-intelligence-plan">
      <h3>{title}</h3>
      <p className="fg-muted">{statusLabel(plan.selectionEligibility)}</p>
      {plan.valid && plan.transfers.length > 0 && (
        <TransferList decision={decision} transfers={plan.transfers} />
      )}
      <dl className="fg-outcome-values">
        {target && before && (
          <div>
            <dt>{name(target)} target gap</dt>
            <dd>{usd(before.fundingGapCents)}</dd>
          </div>
        )}
        {after && (
          <div>
            <dt>Residual target gap</dt>
            <dd>{usd(after.fundingGapCents)}</dd>
          </div>
        )}
        {funding && (
          <div>
            <dt>Destination funding covered</dt>
            <dd>{usd(funding.fundedAmountCents)}</dd>
          </div>
        )}
        {plan.valid && plan.postTransfer && (
          <>
            <div>
              <dt>Remaining portfolio gap</dt>
              <dd>{usd(plan.postTransfer.totalFundingGapCents)}</dd>
            </div>
            {plan.exposureChanges && (
              <div>
                <dt>Newly exposed expected receipts</dt>
                <dd>{usd(plan.exposureChanges.newlyExposed.totalAmountCents)}</dd>
              </div>
            )}
          </>
        )}
        {funding && (
          <div>
            <dt>Soft reserve buffer used</dt>
            <dd>{usd(funding.incrementalSoftReserveConsumptionCents)}</dd>
          </div>
        )}
      </dl>
      {plan.valid && plan.postTransfer && (
        <ul className="fg-intelligence-gaps" aria-label={`${title} new or worsened account gaps`}>
          {plan.gapChanges
            .filter((g) => g.change === 'NEW' || g.change === 'WORSENED')
            .map((g) => {
              const before = plan.baseline.accounts.find(
                (account) => account.accountId === g.accountId,
              );
              const after = plan.postTransfer?.accounts.find(
                (account) => account.accountId === g.accountId,
              );
              return (
                <li key={g.accountId}>
                  <strong>{name(g.accountId)}</strong> · {statusLabel(g.change)}.
                  {before && after && (
                    <>
                      {' '}
                      Account obligation shortfall {usd(before.obligationShortfallCents)} →{' '}
                      {usd(after.obligationShortfallCents)}.
                    </>
                  )}
                </li>
              );
            })}
        </ul>
      )}
      {plan.valid &&
        plan.postTransfer &&
        !plan.gapChanges.some((g) => g.change === 'NEW' || g.change === 'WORSENED') && (
          <p>No new or worsened account funding gaps identified.</p>
        )}
    </section>
  );
}

function dependencyName(decision: SavedDecision, exposure: Exposure, type: string, id: string) {
  const snapshot = decision.inputs.snapshot;

  if (type === 'MILESTONE') return snapshot.milestones.find((m) => m.id === id)?.name ?? id;
  if (type === 'OBLIGATION') {
    const obligation = snapshot.obligations.find((o) => o.id === id);
    if (obligation)
      return `${accountLabel(snapshot.businessId, obligation.fundingAccountId)} obligation`;
  }
  if (type === 'RECEIPT') {
    const receipt = exposure.receiptDetails.find((r) => r.id === id);
    if (receipt)
      return `${accountLabel(snapshot.businessId, receipt.destinationAccountId)} expected receipt`;
  }
  return id;
}
function DependencyDetails({
  decision,
  exposure,
  title,
  explanation,
}: {
  decision: SavedDecision;
  exposure: Exposure;
  title: string;
  explanation: string | undefined;
}) {
  const name = (type: string, id: string) => dependencyName(decision, exposure, type, id);
  return (
    <details className="fg-diagnostics">
      <summary>
        {title} · {usd(exposure.receipts.totalAmountCents)} contingent exposure
      </summary>
      {explanation && <p>{explanation}</p>}
      {exposure.potentiallyAffectedObligationIds.length > 0 && (
        <p>
          Potentially affected obligations:{' '}
          {exposure.potentiallyAffectedObligationIds
            .map((id) => `${name('OBLIGATION', id)} (${id})`)
            .join(', ')}
          .
        </p>
      )}
      {exposure.affectedMilestoneIds.length > 0 && (
        <p>
          Affected milestones:{' '}
          {exposure.affectedMilestoneIds.map((id) => `${name('MILESTONE', id)} (${id})`).join(', ')}
          .
        </p>
      )}
      {exposure.dependencies.length ? (
        <ol className="fg-impact-edges" aria-label="Recorded prerequisite relationships">
          {exposure.dependencies.map((edge) => (
            <li key={edge.id}>
              <span>
                {name(edge.fromNodeType, edge.fromNodeId)}
                <small>{edge.fromNodeId}</small>
              </span>
              <span>is a prerequisite for</span>
              <span>
                {name(edge.toNodeType, edge.toNodeId)}
                <small>{edge.toNodeId}</small>
              </span>
            </li>
          ))}
        </ol>
      ) : (
        <p>No affected dependency relationships identified.</p>
      )}
      {exposure.receipts.receiptIds.length ? (
        <ul className="fg-receipt-list" aria-label="Contingent expected receipts">
          {[...new Set(exposure.receipts.receiptIds)].map((id) => {
            const receipt = exposure.receiptDetails.find((r) => r.id === id);
            return (
              <li key={id}>
                <span>
                  {name('RECEIPT', id)} <small>{id}</small>
                </span>
                {receipt && <strong>{usd(receipt.amountCents)}</strong>}
              </li>
            );
          })}
        </ul>
      ) : (
        <p>No expected receipts are identified in these paths.</p>
      )}
    </details>
  );
}

const claimScopes = {
  DECISION: 'Decision',
  PROPOSAL: 'Original proposal',
  COMPARISON: 'Stored alternative',
} as const;

function SupportingInformation({
  decision,
  response,
  linked,
  objectivesComparable,
}: {
  decision: SavedDecision;
  response: IntelligenceResponse | NarrativeResponse;
  linked: Exposure['dependencies'];
  objectivesComparable: boolean;
}) {
  const { facts, sections, mandatoryWarnings, limitations } = response;
  const warningIds = new Set(mandatoryWarnings.map(({ id }) => id));
  const supporting = sections.filter(({ id }) => !warningIds.has(id));
  const donors =
    facts.alternatives?.donors.filter(({ exclusionReasons }) => exclusionReasons.length) ?? [];
  const proposalExposure = facts.proposal.valid ? facts.proposal.postTransferExposure : null;
  const option = facts.comparison?.plan;
  const comparisonExposure = option?.valid ? option.postTransferExposure : null;
  const diagnostics = [
    {
      label: claimScopes.PROPOSAL,
      notes: facts.proposal.valid
        ? facts.proposal.findings.map(
            (f) => `${f.code} · ${f.subjectId}${f.relatedId ? ` · ${f.relatedId}` : ''}`,
          )
        : facts.proposal.issues,
    },
    {
      label: claimScopes.COMPARISON,
      notes: option?.valid
        ? option.findings.map(
            (f) => `${f.code} · ${f.subjectId}${f.relatedId ? ` · ${f.relatedId}` : ''}`,
          )
        : (option?.issues ?? []),
    },
    {
      label: 'Alternatives search',
      notes: [
        ...facts.invalidAlternativeIssues,
        ...(facts.alternatives?.uncertainties.map(
          (f) => `${f.code} · ${f.subjectId}${f.relatedId ? ` · ${f.relatedId}` : ''}`,
        ) ?? []),
        ...donors.flatMap((donor) =>
          donor.exclusionReasons.map((code) => `${code} · ${donor.accountId}`),
        ),
      ],
    },
  ].filter(({ notes }) => notes.length);
  return (
    <div className="fg-intelligence-support" aria-label="Supporting financial information">
      {mandatoryWarnings.length > 0 && (
        <section aria-label="Mandatory warnings">
          <h4>Warnings and constraints</h4>
          {Object.entries(claimScopes).map(([scope, label]) => {
            const warnings = mandatoryWarnings.filter((claim) => claim.scope === scope);
            return (
              warnings.length > 0 && (
                <div className="fg-support-warning" key={scope}>
                  <h5>{label}</h5>
                  <ul>
                    {warnings.map((claim) => (
                      <li key={claim.id}>{claim.text}</li>
                    ))}
                  </ul>
                </div>
              )
            );
          })}
        </section>
      )}
      {donors.length > 0 && (
        <section aria-label="Donor restrictions">
          <h4>Donor restrictions</h4>
          <dl>
            {donors.map((donor) => (
              <div key={donor.accountId}>
                <dt>{accountLabel(decision.inputs.snapshot.businessId, donor.accountId)}</dt>
                <dd>{donor.exclusionReasons.map(statusLabel).join(', ')}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}
      {facts.comparison && !objectivesComparable && (
        <p>These plans do not establish a comparable funding objective.</p>
      )}
      {supporting.length > 0 && (
        <section aria-label="Supporting claims">
          <h4>Supporting claims</h4>
          <ul>
            {supporting.map((claim) => (
              <li key={claim.id}>
                <strong>{claimScopes[claim.scope]}</strong> · {claim.text}
              </li>
            ))}
          </ul>
        </section>
      )}
      <section aria-label="Recorded downstream dependencies">
        <h4>Recorded dependencies</h4>
        {linked.length > 0 && proposalExposure && (
          <ul
            className="fg-narrative-links"
            aria-label="Recorded links supporting this proposal impact"
          >
            {linked.map((edge) => (
              <li key={edge.id}>
                {dependencyName(decision, proposalExposure, edge.fromNodeType, edge.fromNodeId)} is
                a prerequisite for{' '}
                {dependencyName(decision, proposalExposure, edge.toNodeType, edge.toNodeId)}
              </li>
            ))}
          </ul>
        )}
        {proposalExposure && (
          <DependencyDetails
            decision={decision}
            exposure={proposalExposure}
            title="Original proposal paths"
            explanation={undefined}
          />
        )}
        {comparisonExposure && (
          <DependencyDetails
            decision={decision}
            exposure={comparisonExposure}
            title="Stored alternative paths"
            explanation={undefined}
          />
        )}
        {!proposalExposure && !comparisonExposure && (
          <p>No post-transfer dependency assessment is available.</p>
        )}
      </section>
      {diagnostics.length > 0 && (
        <details className="fg-diagnostics">
          <summary>Technical finding codes</summary>
          <dl>
            {diagnostics.map(({ label, notes }) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>
                  <ul>
                    {notes.map((note, i) => (
                      <li key={i}>
                        <code>{note}</code>
                      </li>
                    ))}
                  </ul>
                </dd>
              </div>
            ))}
          </dl>
        </details>
      )}
      <details className="fg-diagnostics">
        <summary>Analysis limitations</summary>
        <ul>
          {limitations.map((text, i) => (
            <li key={i}>{text}</li>
          ))}
        </ul>
      </details>
    </div>
  );
}

export function IntelligenceContent({
  decision,
  response,
  compact = false,
}: {
  decision: SavedDecision;
  response: IntelligenceResponse | NarrativeResponse;
  compact?: boolean;
}) {
  const { facts, sections, mandatoryWarnings } = response;
  const { proposal, comparison, alternatives } = facts;
  const target = facts.objectiveAccountId;
  const alternativeTarget = alternatives?.destinationAccountId ?? null;
  const targetName = target ? accountLabel(decision.inputs.snapshot.businessId, target) : null;
  const baseline = proposal.valid
    ? proposal.baseline.accounts.find((a) => a.accountId === target)
    : undefined;
  const originalAfter = proposal.valid
    ? proposal.postTransfer?.accounts.find((a) => a.accountId === target)
    : undefined;
  const alternativeAfter = comparison?.plan.valid
    ? comparison.plan.postTransfer?.accounts.find((a) => a.accountId === alternativeTarget)
    : undefined;
  const sharedTarget =
    target !== null &&
    target === alternativeTarget &&
    baseline &&
    alternatives &&
    baseline.fundingGapCents === alternatives.targetGapCents &&
    originalAfter &&
    alternativeAfter &&
    alternativeAfter.fundingGapCents === comparison?.residualTargetGapCents;
  const alternativesOnly =
    decision.inputs.request.transfers.length === 0 &&
    decision.inputs.request.alternativeDestinationAccountId !== null;
  const destination = alternativeTarget
    ? accountLabel(decision.inputs.snapshot.businessId, alternativeTarget)
    : null;
  const optionSummary =
    comparison && alternatives && destination
      ? `The stored option covers ${usd(comparison.fundedAmountCents)} of ${destination}’s ${usd(alternatives.targetGapCents)} target gap. ${usd(comparison.residualTargetGapCents)} remains at that destination.`
      : alternatives?.coverage === 'NO_FUNDING_NEEDED'
        ? 'The selected destination has no funding gap.'
        : alternatives?.coverage === 'NO_PLAN_FOUND'
          ? 'No feasible funding option was found for this destination.'
          : 'No evaluated funding option is available for this search.';
  const summary = alternativesOnly
    ? optionSummary
    : sharedTarget &&
        baseline.fundingGapCents > 0 &&
        originalAfter.fundingGapCents === 0 &&
        alternativeAfter.fundingGapCents === 0
      ? `Both plans close the ${usd(baseline.fundingGapCents)} gap for ${targetName}.`
      : originalAfter && targetName
        ? `The proposal leaves ${usd(originalAfter.fundingGapCents)} of the target gap for ${targetName}.`
        : 'There is no evaluated funding result for a single proposal destination.';
  const proposalExposure = proposal.valid ? proposal.postTransferExposure : null;
  const comparisonExposure = comparison?.plan.valid ? comparison.plan.postTransferExposure : null;
  const donorRestrictions = alternatives?.donors.filter((d) => d.exclusionReasons.length > 0) ?? [];
  const warnings = new Set(mandatoryWarnings.map((c) => c.id));
  const narrative = 'narrative' in response ? response.narrative : null;
  const selected = sections.find((c) => c.id === narrative?.highlightedClaimId);
  const review = sections.find((c) => c.id === narrative?.reviewClaimId);
  const linked =
    proposalExposure?.dependencies.filter((edge) =>
      narrative?.dependencyEdgeIds.includes(edge.id),
    ) ?? [];
  const supporting = sections.filter(
    (c) =>
      !warnings.has(c.id) &&
      c.kind !== 'DEPENDENCIES' &&
      c.id !== narrative?.highlightedClaimId &&
      c.id !== narrative?.reviewClaimId,
  );
  if (compact) {
    const origin = compactOrigin(response);
    const highlight = alternativesOnly && selected?.scope === 'PROPOSAL' ? undefined : selected;
    const priority = alternativesOnly && review?.scope === 'PROPOSAL' ? undefined : review;
    const highlightedPlan = highlight?.scope === 'COMPARISON' ? comparison?.plan : proposal;
    const receiptChanges =
      highlight?.kind === 'RECEIPT_EXPOSURE' &&
      highlight.factPaths.some((path) => path.endsWith('.exposureChanges')) &&
      highlightedPlan?.valid
        ? highlightedPlan.exposureChanges
        : null;
    const receiptLines = receiptChanges
      ? [
          [receiptChanges.newlyExposed.totalAmountCents, 'newly exposed expected receipts'],
          [
            receiptChanges.preExistingRemaining.totalAmountCents,
            'previously exposed receipts still identified',
          ],
          [
            receiptChanges.noLongerIdentified.totalAmountCents,
            'of baseline receipt exposure no longer identified',
          ],
        ].flatMap(([amount, label]) =>
          typeof amount === 'number' && amount > 0 ? [`${usd(amount)} ${label}`] : [],
        )
      : [];
    const highlightText = receiptLines.length
      ? `${receiptLines.join(' · ')}. Exposure is contingent.`
      : highlight?.text;
    return (
      <div className="fg-intelligence-brief">
        <div className="fg-ai-provenance">
          <strong className="fg-ai-badge" data-origin={origin} role="status">
            {compactOrigins[origin]}
            {'cache' in response && response.cache === 'REUSED' ? ' · Reused result' : ''}
          </strong>
          <IntelligenceTrust />
          {response.fallbackReason && response.fallbackReason !== 'PROVIDER_DISABLED' && (
            <small className="fg-ai-fallback-reason">
              {fallbackLabels[response.fallbackReason]}
            </small>
          )}
        </div>
        {alternativesOnly ? (
          <h3>What this funding search found</h3>
        ) : (
          narrative && <h3>{narrative.headline}</h3>
        )}
        <p>{summary}</p>
        {highlightText && highlightText !== summary && (
          <p className="fg-intelligence-highlight">
            <strong>Key finding</strong>
            {highlight && ` · ${claimScopes[highlight.scope]}`} · {highlightText}
          </p>
        )}
        {priority &&
          priority.id !== highlight?.id &&
          priority.text !== highlightText &&
          priority.text !== summary && (
            <p className="fg-intelligence-priority">
              <strong>Review priority</strong> · {claimScopes[priority.scope]} · {priority.text}
            </p>
          )}
        <details>
          <summary>Supporting claims and full warnings</summary>
          <SupportingInformation
            decision={decision}
            response={response}
            linked={linked}
            objectivesComparable={Boolean(sharedTarget)}
          />
        </details>
      </div>
    );
  }
  return (
    <div className="fg-intelligence-content" aria-label="Saved financial explanation">
      <p className="fg-intelligence-origin">
        {'cache' in response && response.cache === 'REUSED' && 'Reused result. '}
        <strong>
          {response.origin === 'MOCK'
            ? 'Offline mock intelligence'
            : response.origin === 'BEDROCK'
              ? 'Bedrock-prioritized intelligence'
              : 'Deterministic analysis'}
        </strong>
        {response.fallbackReason && <> · {fallbackLabels[response.fallbackReason]}</>}
      </p>
      <div className="fg-intelligence-summary">
        {narrative && <h3>{narrative.headline}</h3>}
        <p>{summary}</p>
        {selected && selected.kind !== 'OBJECTIVE' && (
          <p>
            <strong>
              {selected.scope === 'PROPOSAL'
                ? 'Original proposal'
                : selected.scope === 'COMPARISON'
                  ? 'Stored alternative'
                  : 'Decision review'}
            </strong>{' '}
            · {selected.text}
          </p>
        )}
        {review && review.id !== selected?.id && (
          <p>
            <strong>Review priority</strong> · {review.text}
          </p>
        )}
        {linked.length > 0 && proposalExposure && (
          <ul
            className="fg-narrative-links"
            aria-label="Recorded links supporting this proposal impact"
          >
            {linked.map((edge) => (
              <li key={edge.id}>
                {dependencyName(decision, proposalExposure, edge.fromNodeType, edge.fromNodeId)} is
                a prerequisite for{' '}
                {dependencyName(decision, proposalExposure, edge.toNodeType, edge.toNodeId)}
              </li>
            ))}
          </ul>
        )}
        {comparison && !sharedTarget && (
          <p>These plans do not establish a comparable funding objective.</p>
        )}
      </div>
      <div className="fg-intelligence-compare">
        {!alternativesOnly && (
          <ComparisonPlan
            title="Original proposal"
            plan={proposal}
            target={target}
            decision={decision}
          />
        )}
        {comparison && (
          <ComparisonPlan
            title="Stored alternative"
            plan={comparison.plan}
            target={alternativeTarget}
            decision={decision}
            funding={comparison}
          />
        )}
      </div>
      {mandatoryWarnings.length > 0 && (
        <section className="fg-intelligence-warnings" aria-label="Mandatory warnings">
          <h3>Warnings and constraints</h3>
          <ul>
            {mandatoryWarnings.map((c) => (
              <li key={c.id}>{c.text}</li>
            ))}
          </ul>
          {donorRestrictions.length > 0 && (
            <ul aria-label="Donor restrictions">
              {donorRestrictions.map((d) => (
                <li key={d.accountId}>
                  {accountLabel(decision.inputs.snapshot.businessId, d.accountId)}:{' '}
                  {d.exclusionReasons.map(statusLabel).join(', ')}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      <section className="fg-intelligence-dependencies">
        <h3>Downstream dependencies</h3>
        {proposalExposure && (
          <DependencyDetails
            decision={decision}
            exposure={proposalExposure}
            title="Original proposal paths"
            explanation={
              sections.find((c) => c.kind === 'DEPENDENCIES' && c.scope === 'PROPOSAL')?.text
            }
          />
        )}
        {comparisonExposure && (
          <DependencyDetails
            decision={decision}
            exposure={comparisonExposure}
            title="Stored alternative paths"
            explanation={
              sections.find((c) => c.kind === 'DEPENDENCIES' && c.scope === 'COMPARISON')?.text
            }
          />
        )}
        {!proposalExposure && !comparisonExposure && (
          <p>No post-transfer dependency assessment is available.</p>
        )}
      </section>
      {supporting.length > 0 && (
        <details className="fg-diagnostics">
          <summary>Supporting explanation</summary>
          <ul>
            {supporting.map((c) => (
              <li key={c.id}>{c.text}</li>
            ))}
          </ul>
        </details>
      )}
      <details className="fg-diagnostics">
        <summary>Analysis limitations</summary>
        <ul>
          {response.limitations.map((text) => (
            <li key={text}>{text}</li>
          ))}
        </ul>
      </details>
    </div>
  );
}
