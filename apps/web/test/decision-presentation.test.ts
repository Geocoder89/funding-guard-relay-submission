import { expect, test, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { decisionFixture, mainRequest } from './decision.fixture';
import { portfolioFixture } from './portfolio.fixture';
import { DecisionResults } from '../src/decisions/DecisionResults';
import { Decisions } from '../src/decisions/Decisions';
import { createDecisionStore } from '../src/decisions/store';
import type { DecisionState } from '../src/decisions/store';
import { ApiError } from '../src/api/client';
import type { TransferEvaluation } from '@funding-guard/domain';
import type { SavedDecision } from '@funding-guard/contracts';
const result = (d: SavedDecision) =>
  renderToStaticMarkup(
    createElement(DecisionResults, {
      decision: d,
      action: (id) =>
        createElement('button', { 'data-plan': id, disabled: !id }, 'Record simulated decision'),
    }),
  );
function view(patch: Partial<DecisionState> = {}) {
  const store = createDecisionStore();
  const state = { ...store.getSnapshot(), ...patch };
  return renderToStaticMarkup(
    createElement(Decisions, {
      destination: '',
      onEvidence: () => undefined,
      store: { ...store, getSnapshot: () => state },
    }),
  );
}
test('initial form retains composition heading and empty assessment guidance', () => {
  const html = view();
  expect(html).toContain('Edit funding proposal');
  expect(html).toContain('Understand the impact first');
  expect(html).toContain('Loading accounts');
});
test('matching original and rank-one plan consolidate assessment and selection by server ID', () => {
  const d = decisionFixture();
  const html = result(d);
  expect(html).toContain('Your original proposal matches this plan');
  expect(html).toContain('Destination fully funded');
  expect(html.match(/Record simulated decision/g)).toHaveLength(1);
  expect(html.match(/Account comparison &amp; technical findings/g)).toHaveLength(1);
  expect(html).toContain('Baseline destination gap');
  expect(html).toContain('Maximum fundable amount');
  expect(html).toContain('Kitchen renovation');
  expect(html).toContain('Bathroom renovation');
});
test('unsafe original keeps visible shortfall and engine edges separate from safer recommendation', () => {
  const s = portfolioFixture().snapshot;
  const d = decisionFixture({
    ...s,
    obligations: s.obligations.map((o) =>
      o.id === 'bill-a' ? { ...o, outstandingAmountCents: 1000000 } : o,
    ),
  });
  const html = result(d);
  expect(html).toContain('Creates or worsens funding gaps');
  expect(html).toContain('New gap');
  expect(html).toContain('$2,000.00');
  expect(html).toContain('$15,000.00');
  expect(html).toContain('Potential downstream impact');
  expect(html).toContain('Kitchen renovation obligation');
  expect(html).toContain('Recommended funding plan');
  expect(html.match(/Record simulated decision/g)).toHaveLength(2);
  expect(html).not.toContain('Your original proposal matches');
  const primary = html.split('Account comparison &amp; technical findings')[0]!;
  expect(primary).toContain('$15,000.00');
  expect(primary).toContain('Obligation shortfalls');
});
test('partial plan shows residual gaps and requires explicit acknowledgement with disabled selection', () => {
  const s = portfolioFixture().snapshot;
  const d = decisionFixture(
    {
      ...s,
      accounts: s.accounts.map((a) => ({
        ...a,
        settledBalanceCents: a.id === 'A' ? 2000000 : a.id === 'B' ? 400000 : 1400000,
        outgoingTransfersAllowed: a.id !== 'C',
      })),
      obligations: s.obligations.map((o) => ({
        ...o,
        outstandingAmountCents: o.id === 'bill-a' ? 1800000 : o.id === 'bill-b' ? 1000000 : 900000,
      })),
    },
    { transfers: [], alternativeDestinationAccountId: 'B' },
  );
  const html = view({ decision: d });
  expect(html).toContain('Destination partially funded');
  expect(html).toContain('$4,000.00');
  expect(html).toContain('I acknowledge all remaining portfolio gaps');
  expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Record simulated decision/);
  expect(html).toContain('Outgoing transfers restricted');
});
test('evidence-blocked results preserve diagnostic figures and disabled selection', () => {
  const s = portfolioFixture().snapshot;
  const d = decisionFixture({
    ...s,
    evidence: [
      {
        id: 'pending',
        businessId: s.businessId,
        status: 'PENDING_REVIEW',
        material: true,
        matchedObligationId: 'bill-a',
      },
    ],
  });
  const html = view({ decision: d });
  expect(html).toContain('Evidence review required before selection');
  expect(html).toContain('These options are diagnostic');
  expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Record simulated decision/);
  expect(html).toContain('UNRESOLVED_MATERIAL_EVIDENCE');
});
test('stale state keeps warning and disables all selection controls', () => {
  const html = view({
    decision: decisionFixture(),
    error: new ApiError('STALE_DECISION', 409, 'ref'),
  });
  expect(html).toContain('Evaluate again against the current snapshot');
  expect(html).toContain('Reference ref');
  expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Record simulated decision/);
});
test('uncertain recovery retains exact attempt and visible recovery control', () => {
  const html = view({
    uncertain: true,
    attempt: {
      decisionId: 'saved',
      key: 'same-key',
      request: {
        planId: 'stored-plan',
        expectedSnapshotVersion: 1,
        acknowledgements: { residualPortfolioGaps: false },
      },
    },
  });
  expect(html).toContain('Selection outcome is uncertain');
  expect(html).toContain('Check and retry original selection');
  expect(html).toContain('stored-plan');
  expect(html).toContain('Do not start another selection');
});
test('successful selection displays record without hiding no-movement guarantee or enabling selection', () => {
  const d = decisionFixture();
  const html = view({
    decision: d,
    selection: {
      id: 'record',
      decisionId: d.id,
      planId: d.results.plans[0]!.id,
      selectedAt: '2026-12-02T12:00:00Z',
      acknowledgements: { residualPortfolioGaps: false },
      simulated: true,
    },
  });
  expect(html).toContain('Simulated decision recorded');
  expect(html).toContain('Settled balances are unchanged');
  expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Record simulated decision/);
});
test('presentation preserves immutable saved values and passes matched ID unchanged to action', () => {
  const d = decisionFixture(),
    before = structuredClone(d),
    action = vi.fn<(id: string | undefined, evaluation: TransferEvaluation) => null>(() => null);
  renderToStaticMarkup(createElement(DecisionResults, { decision: d, action }));
  expect(d).toEqual(before);
  expect(action).toHaveBeenCalledTimes(1);
  expect(action.mock.calls[0]?.[0]).toBe(d.results.plans[0]!.id);
  expect(d.inputs.request).toEqual(mainRequest);
});

test('confirmed existing record does not claim the original request succeeded', () => {
  const d = decisionFixture();
  const html = view({
    decision: d,
    selectionOrigin: 'EXISTING',
    selection: {
      id: 'another-client-record',
      decisionId: d.id,
      planId: d.results.plans[0]!.id,
      selectedAt: '2026-12-02T12:00:00Z',
      acknowledgements: { residualPortfolioGaps: true },
      simulated: true,
    },
  });
  expect(html).toContain('another-client-record');
  expect(html).toContain('Existing server selection confirmed');
  expect(html).toContain('does not confirm that the original request succeeded');
  expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Record simulated decision/);
});

test('compact decision brief renders engine shortfall, contingent receipts and the canonical split', () => {
  const s = portfolioFixture().snapshot;
  const d = decisionFixture({
    ...s,
    obligations: s.obligations.map((o) =>
      o.id === 'bill-a' ? { ...o, outstandingAmountCents: 1000000 } : o,
    ),
  });
  const html = view({ decision: d });
  expect(html).toContain('Additional obligation shortfall</dt><dd>$2,000.00');
  expect(html).toContain('New contingent receipt exposure</dt><dd>$15,000.00');
  expect(html).toContain('Receipt exposure is contingent');
  expect(html).toContain('Office renovation');
  expect(html).toContain('aria-controls="fg-ripple-inspector"');
  expect(html).toContain('scope="row">Residual destination gap');
  expect(html).toContain('scope="row">Remaining portfolio gap');
  expect(html.match(/Record simulated decision/g)).toHaveLength(2);
});

test('compact matching plan has one selection action and an in-flow comparison action', () => {
  const html = view({ decision: decisionFixture() });
  expect(html.match(/Record simulated decision/g)).toHaveLength(1);
  expect(html).toContain('Your proposal matches this stored funding option');
  expect(html).toContain('Compare options');
});

test('a sticky stale assessment keeps diagnostic results but removes current actions and explanation', () => {
  const html = view({ decision: decisionFixture(), intelligenceInvalidated: true });
  expect(html).toContain('Reassess with current financial information');
  expect(html).toContain('Reevaluate the proposal before recording');
  expect(html).not.toContain('Record simulated decision');
  expect(html).not.toContain('Explain this decision');
});

test('the proposal editor uses a labelled native modal, without evaluating on render', () => {
  const html = view();
  expect(html).toMatch(/<dialog[^>]*aria-labelledby="fg-proposal-title"/);
  expect(html).toContain('Edit &amp; evaluate');
  expect(html).not.toContain('open=""');
});

test('missing obligation due dates remain visible even before intelligence loads', () => {
  const snapshot = portfolioFixture().snapshot;
  const decision = decisionFixture({
    ...snapshot,
    obligations: snapshot.obligations.map((obligation) =>
      obligation.id === 'bill-a' ? { ...obligation, dueDate: null } : obligation,
    ),
  });
  const html = view({ decision });
  expect(html).toContain('Missing obligation due dates');
  expect(html).toContain('Kitchen renovation (bill-a)');
  expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Record simulated decision/);
});

function primaryComparison(decision: SavedDecision) {
  return view({ decision }).split('Financial assessment and technical details')[0]!;
}

test.each(['full', 'partial', 'no plan'] as const)(
  'intentional alternatives-only search has no invalid proposal: %s',
  (kind) => {
    const snapshot = portfolioFixture().snapshot;
    const adjusted =
      kind === 'full'
        ? snapshot
        : {
            ...snapshot,
            accounts: snapshot.accounts.map((account) => ({
              ...account,
              outgoingTransfersAllowed: kind === 'partial' && account.id === 'A',
            })),
            obligations: snapshot.obligations.map((bill) =>
              bill.id === 'bill-a' ? { ...bill, outstandingAmountCents: 1000000 } : bill,
            ),
          };
    const html = primaryComparison(
      decisionFixture(adjusted, { transfers: [], alternativeDestinationAccountId: 'B' }),
    );
    expect(html).toContain('Alternatives-only assessment');
    expect(html).not.toContain('Invalid evaluation');
    expect(html).not.toContain('Your proposal');
    expect(html).toContain(
      kind === 'full'
        ? 'Destination fully funded'
        : kind === 'partial'
          ? 'Destination partially funded'
          : 'No permitted funding plan found',
    );
    if (kind === 'partial') {
      expect(html).toContain('I acknowledge all remaining portfolio gaps');
      expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Record simulated decision/);
      expect(html).toContain('Bathroom renovation remains short $2,000.00');
    }
    if (kind === 'no plan') expect(html).not.toContain('Record simulated decision');
  },
);

test('unavailable search and genuinely invalid proposal retain their diagnostics', () => {
  const snapshot = portfolioFixture().snapshot;
  const badSearch = decisionFixture(snapshot, {
    transfers: [],
    alternativeDestinationAccountId: 'unknown',
  });
  expect(primaryComparison(badSearch)).toContain('Alternative assessment unavailable');
  const invalid = decisionFixture(snapshot, {
    transfers: [{ sourceAccountId: 'A', destinationAccountId: 'A', amountCents: 400000 }],
    alternativeDestinationAccountId: 'B',
  });
  const html = primaryComparison(invalid);
  expect(html).toContain('Invalid evaluation');
  expect(html).toContain('same account transfer');
  expect(html).not.toContain('Record simulated decision');
});

test('the primary warnings show account deterioration despite an improved portfolio gap', () => {
  const snapshot = portfolioFixture().snapshot;
  const decision = decisionFixture({
    ...snapshot,
    obligations: snapshot.obligations.map((bill) =>
      bill.id === 'bill-a' ? { ...bill, outstandingAmountCents: 1000000 } : bill,
    ),
  });
  const { original } = decision.results;
  if (!original.valid) throw new Error('Invalid fixture');
  expect(original.postTransfer!.totalFundingGapCents).toBeLessThan(
    original.baseline.totalFundingGapCents,
  );
  const html = primaryComparison(decision);
  expect(html).toContain('Kitchen renovation · $2,000.00 added account-level obligation shortfall');
  expect(html).toContain('New contingent receipt exposure');
  expect(html).toContain('>Transfer permitted<');
  expect(html).toContain('Simulated selection blocked');
});

test('a reserve-only deficiency is shown separately from obligation shortfall or receipt loss', () => {
  const snapshot = portfolioFixture().snapshot;
  const decision = decisionFixture({
    ...snapshot,
    policy: {
      ...snapshot.policy,
      reserves: snapshot.policy.reserves.map((r) =>
        r.accountId === 'C' ? { ...r, hardReserveCents: 300000 } : r,
      ),
    },
  });
  const { original } = decision.results;
  if (!original.valid) throw new Error('Invalid fixture');
  expect(original.postTransfer).toMatchObject({
    totalReserveDeficiencyCents: 100000,
    totalObligationShortfallCents: 0,
  });
  const html = primaryComparison(decision);
  expect(html).toContain('Additional obligation shortfall</dt><dd>$0.00');
  expect(html).toMatch(/Remaining reserve deficiency<\/th><td[^>]*>\$1,000.00/);
  expect(html).toContain('New contingent receipt exposure</dt><dd>$0.00');
});

test('movement restrictions appear before the collapsible diagnostics', () => {
  const snapshot = portfolioFixture().snapshot;
  const decision = decisionFixture({
    ...snapshot,
    accounts: snapshot.accounts.map((account) =>
      account.id === 'A' ? { ...account, outgoingTransfersAllowed: false } : account,
    ),
  });
  const html = primaryComparison(decision);
  expect(html).toContain('Transfer prohibited');
  expect(html).toContain('Outgoing transfers are restricted · Kitchen renovation');
  expect(html).toContain('Additional obligation shortfall</dt><dd>Unavailable');
});
