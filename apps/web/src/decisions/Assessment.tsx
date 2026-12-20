import type { SavedDecision } from '@funding-guard/contracts';
import type {
  TransferEvaluation,
  DownstreamExposure,
  PortfolioFunding,
  Transfer,
} from '@funding-guard/domain';
import { usd, accountLabel } from '../portfolio/format';
import { Badge } from '../portfolio/Portfolio';
const labels: Record<string, string> = {
  ALLOWED: 'Transfer permitted',
  PROHIBITED: 'Transfer prohibited',
  NO_GAPS: 'No remaining funding gaps',
  EXISTING_GAPS: 'Existing funding gaps remain',
  NEW_OR_WORSENED_GAPS: 'Creates or worsens funding gaps',
  NOT_EVALUATED: 'Funding not evaluated',
  CLEAR: 'No unresolved material evidence identified',
  UNRESOLVED_MATERIAL_EVIDENCE: 'Evidence review required',
  ELIGIBLE: 'Eligible for simulated selection',
  REQUIRES_GAP_ACKNOWLEDGEMENT: 'Remaining gaps require acknowledgement',
  BLOCKED: 'Simulated selection blocked',
  FULL_PLAN: 'Destination fully funded',
  PARTIAL_PLAN: 'Destination partially funded',
  BLOCKED_BY_EVIDENCE: 'Evidence review required',
  NO_PLAN_FOUND: 'No permitted funding plan found',
  NO_FUNDING_NEEDED: 'No destination funding needed',
  NEW: 'New gap',
  WORSENED: 'Worsened gap',
  IMPROVED: 'Improved gap',
  UNCHANGED: 'Unchanged gap',
  OUTGOING_TRANSFERS_RESTRICTED: 'Outgoing transfers restricted',
  TRANSFER_PERMISSION_MISSING: 'No recorded permission',
  TRANSFER_PERMISSION_DENIED: 'Transfer permission denied',
  INSUFFICIENT_SURPLUS: 'No available surplus',
};
export function statusLabel(code: string): string {
  return Object.hasOwn(labels, code) ? labels[code]! : code.replaceAll('_', ' ').toLowerCase();
}
export function AccountName({ decision, id }: { decision: SavedDecision; id: string }) {
  return (
    <span>
      {accountLabel(decision.inputs.snapshot.businessId, id)}{' '}
      <small className="fg-account-id">{id}</small>
    </span>
  );
}
export function TransferList({
  decision,
  transfers,
}: {
  decision: SavedDecision;
  transfers: readonly Transfer[];
}) {
  return (
    <ul className="fg-transfer-list">
      {transfers.map((t, i) => (
        <li key={i}>
          <span>
            <AccountName decision={decision} id={t.sourceAccountId} />{' '}
            <span aria-hidden="true">→</span>{' '}
            <AccountName decision={decision} id={t.destinationAccountId} />
          </span>
          <strong>{usd(t.amountCents)}</strong>
        </li>
      ))}
    </ul>
  );
}
export function Positions({
  funding,
  decision,
  title,
}: {
  funding: PortfolioFunding;
  decision: SavedDecision;
  title: string;
}) {
  return (
    <div className="fg-table-wrap" role="region" aria-label={title} tabIndex={0}>
      <table>
        <caption>{title}</caption>
        <thead>
          <tr>
            <th scope="col">Account</th>
            <th scope="col">Settled</th>
            <th scope="col">Committed</th>
            <th scope="col">Obligation shortfall</th>
            <th scope="col">Reserve deficiency</th>
            <th scope="col">Funding gap</th>
          </tr>
        </thead>
        <tbody>
          {funding.accounts.map((p) => (
            <tr key={p.accountId}>
              <th scope="row">
                <AccountName decision={decision} id={p.accountId} />
              </th>
              <td>{usd(p.settledBalanceCents)}</td>
              <td>{usd(p.committedCents)}</td>
              <td>{usd(p.obligationShortfallCents)}</td>
              <td>{usd(p.reserveDeficiencyCents)}</td>
              <td>{usd(p.fundingGapCents)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
export function Trace({
  exposure,
  decision,
  title,
}: {
  exposure: DownstreamExposure;
  decision: SavedDecision;
  title: string;
}) {
  const s = decision.inputs.snapshot;
  const node = (type: string, id: string) => {
    const obligation = s.obligations.find((o) => o.id === id),
      receipt = s.expectedReceipts.find((r) => r.id === id);
    return type === 'MILESTONE'
      ? (s.milestones.find((m) => m.id === id)?.name ?? id)
      : type === 'OBLIGATION' && obligation
        ? `${accountLabel(s.businessId, obligation.fundingAccountId)} obligation`
        : type === 'RECEIPT' && receipt
          ? `${accountLabel(s.businessId, receipt.destinationAccountId)} expected receipt`
          : id;
  };
  return (
    <section className="fg-impact">
      <h4>{title}</h4>
      <p className="fg-muted">
        {usd(exposure.receipts.totalAmountCents)} in contingent receipt exposure
      </p>
      {exposure.dependencies.length > 0 ? (
        <ol className="fg-impact-edges" aria-label={title}>
          {exposure.dependencies.map((edge) => (
            <li key={edge.id}>
              <span>
                {node(edge.fromNodeType, edge.fromNodeId)}
                <small>{edge.fromNodeId}</small>
              </span>
              <span aria-label="may affect">→</span>
              <span>
                {node(edge.toNodeType, edge.toNodeId)}
                <small>{edge.toNodeId}</small>
              </span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="fg-muted">No affected dependency edges identified.</p>
      )}
      {exposure.receipts.receiptIds.length > 0 && (
        <ul className="fg-receipt-list">
          {exposure.receipts.receiptIds.map((id) => (
            <li key={id}>
              <span>
                {node('RECEIPT', id)} <small>{id}</small>
              </span>
              <strong>{usd(s.expectedReceipts.find((r) => r.id === id)!.amountCents)}</strong>
            </li>
          ))}
        </ul>
      )}
      <p className="fg-muted">Exposure is conditional, not a guaranteed loss or delay.</p>
    </section>
  );
}
export function Assessment({
  evaluation: e,
  decision,
  historical = false,
}: {
  historical?: boolean;
  evaluation: TransferEvaluation;
  decision: SavedDecision;
}) {
  if (!e.valid)
    return (
      <div role="alert" className="fg-notice">
        <h3>Invalid evaluation — selection blocked</h3>
        <ul>
          {e.issues.map((issue, i) => (
            <li key={i}>
              {issue.code}: {issue.path}
            </li>
          ))}
        </ul>
      </div>
    );
  const risk = e.selectionEligibility === 'BLOCKED';
  return (
    <>
      <div className={`fg-assessment-summary ${risk ? 'fg-assessment-risk' : ''}`}>
        <Badge risk={risk}>
          {historical && 'Saved eligibility: '}
          {statusLabel(e.selectionEligibility)}
        </Badge>
        <h3>{statusLabel(e.funding)}</h3>
        <p>{statusLabel(e.movement)}</p>
        <p className={e.evidence !== 'CLEAR' ? 'fg-risk' : 'fg-muted'}>{statusLabel(e.evidence)}</p>
      </div>
      {e.postTransfer ? (
        <>
          <dl className="fg-outcome-values">
            <div>
              <dt>Remaining portfolio gap</dt>
              <dd className={e.postTransfer.totalFundingGapCents > 0 ? 'fg-risk' : ''}>
                {usd(e.postTransfer.totalFundingGapCents)}
              </dd>
            </div>
            <div>
              <dt>Obligation shortfalls</dt>
              <dd>{usd(e.postTransfer.totalObligationShortfallCents)}</dd>
            </div>
            <div>
              <dt>Reserve deficiencies</dt>
              <dd>{usd(e.postTransfer.totalReserveDeficiencyCents)}</dd>
            </div>
            <div>
              <dt>Newly exposed receipts</dt>
              <dd
                className={
                  (e.exposureChanges?.newlyExposed.totalAmountCents ?? 0) > 0 ? 'fg-risk' : ''
                }
              >
                {e.exposureChanges
                  ? usd(e.exposureChanges.newlyExposed.totalAmountCents)
                  : 'Not evaluated'}
              </dd>
            </div>
          </dl>
          <ul className="fg-gap-list" aria-label="Remaining portfolio gaps">
            {e.postTransfer.accounts
              .filter((p) => p.fundingGapCents > 0)
              .map((p) => (
                <li key={p.accountId}>
                  <AccountName decision={decision} id={p.accountId} />
                  <strong>{usd(p.fundingGapCents)}</strong>
                </li>
              ))}
          </ul>
        </>
      ) : (
        <p className="fg-notice">
          No post-transfer positions are available for prohibited movement.
        </p>
      )}
      {e.gapChanges.some((g) => g.change === 'NEW' || g.change === 'WORSENED') && (
        <ul className="fg-critical-gaps">
          {e.gapChanges
            .filter((g) => g.change === 'NEW' || g.change === 'WORSENED')
            .map((g) => (
              <li key={g.accountId}>
                <strong>
                  {statusLabel(g.change)} · <AccountName decision={decision} id={g.accountId} />
                </strong>
                <span>
                  {usd(g.beforeCents)} → {usd(g.afterCents)}
                </span>
              </li>
            ))}
        </ul>
      )}
      {e.postTransferExposure && e.postTransferExposure.dependencies.length > 0 && (
        <Trace
          exposure={e.postTransferExposure}
          decision={decision}
          title="Potential downstream impact"
        />
      )}
      <details className="fg-diagnostics">
        <summary>Account comparison &amp; technical findings</summary>
        <Positions funding={e.baseline} decision={decision} title="Baseline positions" />
        {e.postTransfer && (
          <Positions funding={e.postTransfer} decision={decision} title="Post-transfer positions" />
        )}
        <ul>
          {e.gapChanges.map((g) => (
            <li key={g.accountId}>
              <AccountName decision={decision} id={g.accountId} /> — {statusLabel(g.change)}:{' '}
              {usd(g.beforeCents)} → {usd(g.afterCents)}
            </li>
          ))}
        </ul>
        <dl>
          <dt>Movement / funding / evidence / selection codes</dt>
          <dd>
            {e.movement} · {e.funding} · {e.evidence} · {e.selectionEligibility}
          </dd>
        </dl>
        <ul>
          {e.findings.map((f, i) => (
            <li key={i}>
              {f.code}: {f.subjectId}
              {f.relatedId && ` → ${f.relatedId}`}
            </li>
          ))}
        </ul>
        <Trace
          exposure={e.baselineExposure}
          decision={decision}
          title="Baseline downstream impact"
        />
        {e.postTransferExposure && (
          <Trace
            exposure={e.postTransferExposure}
            decision={decision}
            title="Post-transfer downstream impact"
          />
        )}
        {e.exposureChanges && (
          <dl className="fg-exposure-changes">
            {(
              [
                ['Newly exposed', e.exposureChanges.newlyExposed],
                ['Pre-existing remaining', e.exposureChanges.preExistingRemaining],
                ['No longer identified', e.exposureChanges.noLongerIdentified],
              ] as const
            ).map(([label, v]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>
                  {usd(v.totalAmountCents)} — {v.receiptIds.join(', ') || 'No receipts'}
                </dd>
              </div>
            ))}
          </dl>
        )}
        <p className="fg-muted">No longer identified exposure does not guarantee payment.</p>
      </details>
    </>
  );
}
