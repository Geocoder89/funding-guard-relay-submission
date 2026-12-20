import { useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { SavedDecision } from '@funding-guard/contracts';
import type { TransferEvaluation } from '@funding-guard/domain';
import { storedPlan } from '../api/decision-response';
import { accountLabel, usd } from '../portfolio/format';
import { statusLabel, TransferList } from './Assessment';
import { DecisionResults } from './DecisionResults';
import { IntelligencePanel } from './Intelligence';
import { RippleMap } from './RippleMap';

export function additionalShortfall(evaluation: TransferEvaluation): number | null {
  if (!evaluation.valid || !evaluation.postTransfer) return null;
  const before = new Map(
    evaluation.baseline.accounts.map((account) => [
      account.accountId,
      account.obligationShortfallCents,
    ]),
  );
  if (evaluation.postTransfer.accounts.some(({ accountId }) => !before.has(accountId))) return null;
  return evaluation.postTransfer.accounts.reduce(
    (total, account) =>
      total + Math.max(0, account.obligationShortfallCents - before.get(account.accountId)!),
    0,
  );
}

const money = (cents: number | null | undefined) => (cents == null ? 'Unavailable' : usd(cents));
const newReceipts = (evaluation: TransferEvaluation) =>
  evaluation.valid ? evaluation.exposureChanges?.newlyExposed.totalAmountCents : undefined;
type PlanAction = (id: string | undefined, evaluation: TransferEvaluation) => ReactNode;

const movementReasons: Record<string, string> = {
  OUTGOING_TRANSFERS_RESTRICTED: 'Outgoing transfers are restricted',
  TRANSFER_PERMISSION_MISSING: 'No transfer permission is recorded',
  TRANSFER_PERMISSION_DENIED: 'Transfer permission is denied',
  CHAINED_TRANSFERS: 'Incoming transfers cannot fund another transfer in this plan',
  INSUFFICIENT_SETTLED_CASH: 'Insufficient settled cash',
  HARD_RESERVE_BREACH: 'The transfer would breach the hard reserve',
};

function PlanSafeguards({
  decision,
  label,
  evaluation,
}: {
  decision: SavedDecision;
  label: string;
  evaluation: TransferEvaluation;
}) {
  if (!evaluation.valid) return null;
  const { businessId } = decision.inputs.snapshot;
  const name = (id: string) => accountLabel(businessId, id);
  const movement = evaluation.findings.flatMap((finding) => {
    const reason = Object.hasOwn(movementReasons, finding.code)
      ? movementReasons[finding.code]
      : undefined;
    return reason
      ? [
          `${reason} · ${name(finding.subjectId)}${finding.relatedId ? ' → ' + name(finding.relatedId) : ''}`,
        ]
      : [];
  });
  const positions = evaluation.postTransfer?.accounts ?? [];
  const worsened = positions.flatMap((after) => {
    const before = evaluation.baseline.accounts.find(
      (account) => account.accountId === after.accountId,
    );
    if (!before) return [];
    const shortfall = after.obligationShortfallCents - before.obligationShortfallCents;
    const reserve = after.reserveDeficiencyCents - before.reserveDeficiencyCents;
    return shortfall > 0 || reserve > 0
      ? [
          {
            id: after.accountId,
            text: [
              shortfall > 0 ? `${usd(shortfall)} added account-level obligation shortfall` : null,
              reserve > 0 ? `${usd(reserve)} added reserve deficiency` : null,
            ]
              .filter(Boolean)
              .join(' · '),
          },
        ]
      : [];
  });
  const exposure = evaluation.exposureChanges;
  const previous =
    exposure?.preExistingRemaining.totalAmountCents ??
    evaluation.baselineExposure.receipts.totalAmountCents;
  const remaining =
    evaluation.selectionEligibility === 'REQUIRES_GAP_ACKNOWLEDGEMENT'
      ? positions.filter((p) => p.fundingGapCents > 0)
      : [];
  if (!movement.length && !worsened.length && previous === 0 && remaining.length === 0) return null;
  return (
    <ul className="fg-plan-cautions" aria-label={label + ' safeguards'}>
      {movement.map((reason) => (
        <li key={reason}>{reason}.</li>
      ))}
      {worsened.map(({ id, text }) => (
        <li key={id}>
          {name(id)} · {text}.
        </li>
      ))}
      {previous > 0 && (
        <li>
          {usd(previous)} in{' '}
          {exposure
            ? 'previously exposed receipts still identified'
            : 'baseline contingent receipt exposure'}
          .
        </li>
      )}
      {remaining.map(({ accountId, fundingGapCents }) => (
        <li key={accountId}>
          {name(accountId)} remains short {usd(fundingGapCents)}.
        </li>
      ))}
    </ul>
  );
}

export function DecisionExperience({
  decision,
  currentVersion,
  invalidated,
  action,
  onEvidence,
  onStale,
}: {
  decision: SavedDecision;
  currentVersion: number | null;
  invalidated: boolean;
  action: PlanAction;
  onEvidence: () => void;
  onStale: (id: string, version: number) => void;
}) {
  const [rank, setRank] = useState(0);
  const comparisonRef = useRef<HTMLElement>(null);
  const { original, alternatives } = decision.results;
  const search = alternatives?.valid ? alternatives : null;
  const option = search?.candidates[rank];
  const optionPrimary =
    option?.evaluation.selectionEligibility === 'ELIGIBLE' ||
    original.selectionEligibility !== 'ELIGIBLE';
  const optionId = option && storedPlan(decision, option.transfers, 'ALTERNATIVE')?.id;
  const originalId = original.valid
    ? storedPlan(decision, original.transfers, 'ORIGINAL')?.id
    : undefined;
  const samePlan = originalId !== undefined && originalId === optionId;
  const stale =
    invalidated || (currentVersion !== null && currentVersion > decision.snapshotVersion);
  const pending = decision.inputs.snapshot.evidence.some(
    (e) => e.material && e.status === 'PENDING_REVIEW',
  );
  const snapshot = decision.inputs.snapshot;
  const transfers = decision.inputs.request.transfers;
  const alternativesOnly =
    transfers.length === 0 && decision.inputs.request.alternativeDestinationAccountId !== null;
  const hasInvalidProposal =
    !original.valid &&
    (!alternativesOnly || original.issues.some((issue) => issue.code !== 'EMPTY_PLAN'));
  const lead = transfers.length ? original : option?.evaluation;
  const destinations = new Set(transfers.map((t) => t.destinationAccountId));
  const proposedTarget = destinations.size === 1 ? transfers[0]?.destinationAccountId : undefined;
  const objective = search?.destinationAccountId ?? proposedTarget;
  const originalTargetGap =
    original.valid && objective && proposedTarget === objective
      ? original.postTransfer?.accounts.find((account) => account.accountId === objective)
          ?.fundingGapCents
      : undefined;
  const targetGap =
    search?.targetGapCents ??
    (original.valid
      ? original.baseline.accounts.find((account) => account.accountId === objective)
          ?.fundingGapCents
      : undefined);
  const after = (evaluation: TransferEvaluation | undefined) =>
    evaluation?.valid ? evaluation.postTransfer : null;
  const values = [
    [
      'Destination gap covered',
      money(
        targetGap !== undefined && originalTargetGap !== undefined
          ? Math.max(0, targetGap - originalTargetGap)
          : undefined,
      ),
      money(option?.fundedAmountCents),
    ],
    ['Residual destination gap', money(originalTargetGap), money(option?.residualTargetGapCents)],
    [
      'Remaining portfolio gap',
      money(after(original)?.totalFundingGapCents),
      money(after(option?.evaluation)?.totalFundingGapCents),
    ],
    [
      'Additional obligation shortfall',
      money(additionalShortfall(original)),
      money(option && additionalShortfall(option.evaluation)),
    ],
    [
      'Remaining reserve deficiency',
      money(after(original)?.totalReserveDeficiencyCents),
      money(after(option?.evaluation)?.totalReserveDeficiencyCents),
    ],
    [
      'New contingent receipt exposure',
      money(newReceipts(original)),
      money(option && newReceipts(option.evaluation)),
    ],
    [
      'Transfer permission',
      original.valid ? statusLabel(original.movement) : 'Unavailable',
      option ? statusLabel(option.evaluation.movement) : 'Unavailable',
    ],
    [
      'Simulated selection',
      stale ? 'Reevaluate required' : statusLabel(original.selectionEligibility),
      option
        ? stale
          ? 'Reevaluate required'
          : statusLabel(option.evaluation.selectionEligibility)
        : 'Unavailable',
    ],
  ];
  const restrictions = search?.donors.filter(({ exclusionReasons }) => exclusionReasons.length);
  const unknownDueDates = new Set(
    [...(original.valid ? original.findings : []), ...(search?.uncertainties ?? [])]
      .filter(({ code }) => code === 'UNKNOWN_OBLIGATION_DUE_DATE')
      .map(({ subjectId }) => subjectId),
  );
  return (
    <div className="fg-experience">
      <section className="fg-decision-brief" aria-labelledby="fg-brief-title">
        <div className="fg-brief-grid">
          <div>
            <p className="fg-brief-meta">Decision brief · Snapshot {decision.snapshotVersion}</p>
            <p
              className="fg-brief-status"
              data-eligible={
                !stale &&
                !pending &&
                (transfers.length
                  ? original.selectionEligibility
                  : search?.selectionEligibility) === 'ELIGIBLE'
              }
            >
              {stale
                ? 'Reevaluation required'
                : pending
                  ? 'Evidence review required'
                  : transfers.length
                    ? statusLabel(original.selectionEligibility)
                    : search
                      ? statusLabel(search.selectionEligibility)
                      : 'No plan available'}
            </p>
            <h2 id="fg-brief-title" tabIndex={-1}>
              {stale
                ? 'Reassess with current financial information'
                : pending
                  ? 'Verify evidence before selecting a plan'
                  : objective
                    ? `${alternativesOnly ? 'Funding options for' : 'Fund'} ${accountLabel(snapshot.businessId, objective)}`
                    : 'Review your proposed transfers'}
            </h2>
            {alternativesOnly && <p className="fg-brief-meta">Alternatives-only assessment</p>}
            {objective && targetGap !== undefined && (
              <p>{usd(targetGap)} destination funding gap</p>
            )}
            {transfers.length > 0 && <TransferList decision={decision} transfers={transfers} />}
          </div>
          <dl className="fg-brief-metrics">
            <div>
              <dt>Additional obligation shortfall</dt>
              <dd>{money(lead && additionalShortfall(lead))}</dd>
            </div>
            <div>
              <dt>New contingent receipt exposure</dt>
              <dd>{money(lead && newReceipts(lead))}</dd>
            </div>
          </dl>
        </div>
        {!stale && !pending && (
          <div className="fg-mobile-next">
            <button
              type="button"
              className="fg-button fg-primary"
              onClick={() => comparisonRef.current?.focus()}
            >
              Compare options
            </button>
          </div>
        )}
        <IntelligencePanel
          decision={decision}
          currentVersion={currentVersion}
          invalidated={invalidated}
          compact
          comparisonPlanId={optionId ?? null}
          onStale={onStale}
        />
      </section>
      {pending && (
        <section className="fg-experience-notice fg-material-warning">
          <div>
            <strong>Material evidence blocks simulated selection</strong>
            <p>Review and verify the evidence, then evaluate again.</p>
          </div>
          <button type="button" className="fg-button" onClick={onEvidence}>
            Review evidence
          </button>
        </section>
      )}
      {unknownDueDates.size > 0 && (
        <section className="fg-experience-notice">
          <div>
            <strong>Missing obligation due dates</strong>
            <p>
              Simulated selection requires known due dates for these obligations:{' '}
              {[...unknownDueDates]
                .map((id) => {
                  const obligation = snapshot.obligations.find((item) => item.id === id);
                  return obligation
                    ? `${accountLabel(snapshot.businessId, obligation.fundingAccountId)} (${id})`
                    : id;
                })
                .join(', ')}
              .
            </p>
          </div>
        </section>
      )}
      {hasInvalidProposal && !original.valid && (
        <section className="fg-experience-notice" role="alert">
          <div>
            <strong>Invalid evaluation</strong>
            <ul>
              {original.issues.map((issue, i) => (
                <li key={i}>
                  {statusLabel(issue.code)} · {issue.path}
                </li>
              ))}
            </ul>
          </div>
        </section>
      )}

      <div className="fg-experience-analysis">
        <section
          className="fg-experience-panel fg-compare-panel"
          ref={comparisonRef}
          tabIndex={-1}
          aria-labelledby="fg-compare-title"
        >
          <h2 id="fg-compare-title">Compare funding options</h2>
          {search && (
            <p className="fg-muted">
              {statusLabel(search.coverage)} · Maximum fundable amount{' '}
              {usd(search.maximumFundableCents)}
            </p>
          )}
          {search && proposedTarget && proposedTarget !== search.destinationAccountId && (
            <p>The proposal and funding option have different destinations.</p>
          )}
          {search && search.candidates.length > 1 && (
            <label className="fg-compare-picker">
              Backend-ranked option
              <select value={rank} onChange={(event) => setRank(Number(event.target.value))}>
                {search.candidates.map((_, index) => (
                  <option key={index} value={index}>
                    Option {index + 1}
                  </option>
                ))}
              </select>
            </label>
          )}
          {option ? (
            <div className="fg-option-transfer">
              <div className="fg-option-title">
                <strong>
                  Option {rank + 1} · {usd(option.fundedAmountCents)} funded
                </strong>
                <span
                  className="fg-plan-status"
                  data-eligibility={stale ? 'STALE' : option.evaluation.selectionEligibility}
                >
                  {stale
                    ? 'Reevaluate required'
                    : statusLabel(option.evaluation.selectionEligibility)}
                </span>
              </div>
              <div className="fg-composition" aria-hidden="true">
                {option.transfers.map((transfer, index) => (
                  <span key={index} style={{ flexGrow: transfer.amountCents }} />
                ))}
              </div>
              <TransferList decision={decision} transfers={option.transfers} />
            </div>
          ) : (
            <p role={alternatives && !alternatives.valid ? 'alert' : undefined}>
              {search
                ? 'No stored alternative is available.'
                : alternatives
                  ? 'Alternative assessment unavailable.'
                  : 'No alternative search was requested.'}
            </p>
          )}
          {(transfers.length > 0 || option) && (
            <table className="fg-aligned-comparison">
              <caption className="fg-accessible-only">Saved funding outcome by plan</caption>
              <thead>
                <tr>
                  <th scope="col">Financial outcome</th>
                  {transfers.length > 0 && <th scope="col">Your proposal</th>}
                  {option && <th scope="col">Funding option</th>}
                </tr>
              </thead>
              <tbody>
                {values.map(([label, originalValue, alternativeValue], index) => {
                  const risks =
                    label === 'Additional obligation shortfall'
                      ? [
                          additionalShortfall(original),
                          option && additionalShortfall(option.evaluation),
                        ]
                      : label === 'New contingent receipt exposure'
                        ? [newReceipts(original), option && newReceipts(option.evaluation)]
                        : label === 'Remaining reserve deficiency'
                          ? [
                              after(original)?.totalReserveDeficiencyCents,
                              after(option?.evaluation)?.totalReserveDeficiencyCents,
                            ]
                          : [];
                  const eligibility = label === 'Simulated selection';
                  return (
                    <tr
                      key={label}
                      className={
                        index === 3 || index === 5 || eligibility ? 'fg-key-outcome' : undefined
                      }
                    >
                      <th scope="row">{label}</th>
                      {transfers.length > 0 && (
                        <td
                          data-risk={(risks[0] ?? 0) > 0}
                          data-eligibility={
                            eligibility && !stale ? original.selectionEligibility : undefined
                          }
                        >
                          {originalValue}
                        </td>
                      )}
                      {option && (
                        <td
                          data-risk={(risks[1] ?? 0) > 0}
                          data-eligibility={
                            eligibility && !stale
                              ? option.evaluation.selectionEligibility
                              : undefined
                          }
                        >
                          {alternativeValue}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
          {option && option.incrementalSoftReserveConsumptionCents > 0 && (
            <p>
              Option uses {usd(option.incrementalSoftReserveConsumptionCents)} of soft reserves.
            </p>
          )}
          {transfers.length > 0 && (
            <PlanSafeguards decision={decision} label="Proposal" evaluation={original} />
          )}
          {option && !samePlan && (
            <PlanSafeguards
              decision={decision}
              label="Funding option"
              evaluation={option.evaluation}
            />
          )}
          {restrictions && restrictions.length > 0 && (
            <ul className="fg-donor-restrictions" aria-label="Donor restrictions">
              {restrictions.map((d) => (
                <li key={d.accountId}>
                  {accountLabel(snapshot.businessId, d.accountId)} ·{' '}
                  {d.exclusionReasons.map(statusLabel).join(', ')}
                </li>
              ))}
            </ul>
          )}
          {samePlan && <p>Your proposal matches this stored funding option.</p>}
          {stale ? (
            <p>Reevaluate the proposal before recording a decision.</p>
          ) : hasInvalidProposal && transfers.length > 0 ? (
            <p>Correct the proposal and evaluate again before recording a decision.</p>
          ) : (
            <div className="fg-compare-actions">
              {option && (
                <div data-primary={optionPrimary}>
                  <strong>Funding option</strong>
                  {action(optionId, option.evaluation)}
                </div>
              )}
              {!samePlan && transfers.length > 0 && (
                <div data-primary={!option || !optionPrimary}>
                  <strong>Your proposal</strong>
                  {action(originalId, original)}
                </div>
              )}
            </div>
          )}
          <p className="fg-muted">Simulation only. No funds are moved or reserved.</p>
        </section>
        <RippleMap key={optionId ?? rank} decision={decision} alternative={option?.evaluation} />
      </div>
      <details className="fg-experience-diagnostics">
        <summary>Financial assessment and technical details</summary>
        <DecisionResults decision={decision} action={() => null} readOnly />
      </details>
    </div>
  );
}
