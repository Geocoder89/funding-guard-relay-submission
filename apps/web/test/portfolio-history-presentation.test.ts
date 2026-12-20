import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test, vi } from 'vitest';
import { HistoryDetail } from '../src/history/History';
import { PortfolioView } from '../src/portfolio/Portfolio';
import {
  coverageScale,
  coverageShare,
  grossRawSurplus,
  AccountCoverage,
} from '../src/portfolio/AccountCoverage';
import { decisionFixture, mainRequest } from './decision.fixture';
import { portfolioFixture } from './portfolio.fixture';

function fundingPositions() {
  const { evaluation } = portfolioFixture();
  if (!evaluation.valid) throw new Error('Invalid portfolio fixture');
  return evaluation.funding.accounts;
}

test('account coverage uses the same max of cash and required funding across accounts', () => {
  const positions = fundingPositions();
  expect(coverageScale(positions)).toBe(1200000);
  const bathroom = positions.find((p) => p.accountId === 'B')!;
  expect(coverageShare(bathroom.settledBalanceCents, coverageScale(positions))).toBe('25%');
  expect(coverageScale([{ ...bathroom, requiredCents: 1500000 }])).toBe(1500000);
  expect(coverageShare(Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER)).toBe('100%');
});

test('zero positions produce a valid empty chart without nonfinite widths', () => {
  const [first] = fundingPositions();
  const zero = {
    ...first!,
    settledBalanceCents: 0,
    committedCents: 0,
    hardReserveCents: 0,
    requiredCents: 0,
    obligationShortfallCents: 0,
    reserveDeficiencyCents: 0,
    fundingGapCents: 0,
    rawSurplusCents: 0,
  };
  expect(coverageScale([zero])).toBe(0);
  const html = renderToStaticMarkup(
    createElement(AccountCoverage, { positions: [zero], name: (id) => id }),
  );
  expect(html).toContain('width:0%');
  expect(html).toContain('$0.00');
  expect(html).not.toMatch(/NaN|Infinity/);
  const empty = renderToStaticMarkup(
    createElement(AccountCoverage, { positions: [], name: (id) => id }),
  );
  expect(empty).toContain('No assessed account positions');
});

test('gross raw surplus is separate from account gaps and is safely aggregated', () => {
  const positions = fundingPositions();
  expect(grossRawSurplus(positions)).toBe(600000);
  expect(
    grossRawSurplus(positions.map((p) => ({ ...p, rawSurplusCents: Number.MAX_SAFE_INTEGER }))),
  ).toBeNull();
  const html = renderToStaticMarkup(
    createElement(PortfolioView, {
      state: { status: 'ready', data: portfolioFixture() },
      refresh: vi.fn(),
    }),
  );
  expect(html).toMatch(/Gross raw surplus<\/small><strong><span[^>]*>\$6,000\.00/);
  expect(html).toMatch(/Account funding gaps<\/small><strong><span[^>]*>\$4,000\.00/);
});

test('restricted accounts retain raw surplus and show zero permission-aware surplus', () => {
  const [first] = fundingPositions();
  const restricted = { ...first!, eligibleDestinationAccountIds: [], transferableSurplusCents: 0 };
  const html = renderToStaticMarkup(
    createElement(AccountCoverage, { positions: [restricted], name: (id) => id }),
  );
  expect(html).toContain('No eligible outgoing destinations');
  expect(html).toContain('$4,000.00 raw surplus');
  expect(html).toContain('Permission-aware transferable surplus</dt><dd>$0.00');
  expect(html).toContain('Unfunded hard reserve');
});

test('Portfolio funding actions expose an account destination and disable it during blocked recovery', () => {
  const state = { status: 'ready' as const, data: portfolioFixture() };
  const render = (reviewBlocked: boolean) =>
    renderToStaticMarkup(
      createElement(PortfolioView, {
        state,
        reviewBlocked,
        refresh: vi.fn(),
        onReview: vi.fn(),
      }),
    );
  expect(render(false)).toContain('aria-label="Review funding options for Bathroom renovation"');
  expect(render(true)).toMatch(
    /<button[^>]*disabled=""[^>]*aria-label="Review funding options for Bathroom renovation"/,
  );
  expect(render(true)).toContain('Resolve the active evidence or selection request');
});

test('history presents an actual stored canonical selection independently from snapshot freshness', () => {
  const decision = decisionFixture();
  const plan = decision.results.plans.find(({ roles }) => roles.includes('ORIGINAL'))!;
  const html = renderToStaticMarkup(
    createElement(HistoryDetail, {
      detail: {
        decision,
        current: { snapshotVersion: 3, stale: true },
        selection: {
          id: 'selection-fixture',
          decisionId: decision.id,
          planId: plan.id,
          selectedAt: decision.recordedAt,
          simulated: true,
          acknowledgements: { residualPortfolioGaps: false },
        },
      },
      blocked: false,
      onReassess: vi.fn(),
    }),
  );
  expect(html).toContain('Recorded simulated selection');
  expect(html).toContain('selection-fixture');
  expect(html).toContain(plan.id);
  expect(html).toContain('Saved snapshot 1 · Current snapshot at detail read 3');
  expect(html).toContain('New contingent receipt exposure');
  expect(html).not.toContain('Record simulated decision');
});

test('history shows unavailable post-transfer figures for a prohibited proposal and disables blocked reassessment', () => {
  const { snapshot } = portfolioFixture();
  const decision = decisionFixture(
    {
      ...snapshot,
      accounts: snapshot.accounts.map((a) =>
        a.id === 'A' ? { ...a, outgoingTransfersAllowed: false } : a,
      ),
    },
    mainRequest,
  );
  const html = renderToStaticMarkup(
    createElement(HistoryDetail, {
      detail: { decision, current: { snapshotVersion: 1, stale: false }, selection: null },
      blocked: true,
      onReassess: vi.fn(),
    }),
  );
  expect(html).toContain('Transfer prohibited');
  expect(html).toContain('Portfolio gap after transfer</dt><dd>Unavailable');
  expect(html).toMatch(/<button[^>]*disabled="">Reassess with current information/);
  expect(html).toContain('Resolve the active evidence or selection request before reassessing');
});

test('an invalid saved proposal cannot inherit eligibility from a separate alternative', () => {
  const decision = decisionFixture(undefined, {
    ...mainRequest,
    transfers: [{ sourceAccountId: 'A', destinationAccountId: 'A', amountCents: 400000 }],
  });
  expect(decision.results.original.valid).toBe(false);
  expect(decision.results.alternatives?.selectionEligibility).toBe('ELIGIBLE');
  const html = renderToStaticMarkup(
    createElement(HistoryDetail, {
      detail: { decision, current: { snapshotVersion: 2, stale: true }, selection: null },
      blocked: false,
      onReassess: vi.fn(),
    }),
  );
  const summary = html.slice(
    html.indexOf('fg-history-outcome'),
    html.indexOf('fg-history-selection'),
  );
  expect(summary).toContain('Saved movement assessment unavailable');
  expect(summary).toContain('Simulated selection blocked at saved snapshot');
  expect(summary).not.toContain('Eligible for simulated selection');
});
