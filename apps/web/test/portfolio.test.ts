import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import type { PortfolioResponse } from '@funding-guard/contracts';
import { evaluateSnapshot } from '@funding-guard/domain';
import { PortfolioView } from '../src/portfolio/Portfolio';
import { ApiError } from '../src/api/client';
import type { PortfolioState } from '../src/portfolio/store';
import { accountLabel, dateLabel, usd } from '../src/portfolio/format';
import { portfolioFixture } from './portfolio.fixture';
const render = (state: PortfolioState) =>
  renderToStaticMarkup(createElement(PortfolioView, { state, refresh: () => undefined }));
const ready = (data = portfolioFixture()) => render({ status: 'ready', data });
test('main portfolio displays authoritative totals, dates, account identities and revision IDs', () => {
  const html = ready();
  for (const value of [
    '$23,000.00',
    '$21,000.00',
    '$4,000.00',
    '$2,000.00',
    'Kitchen renovation',
    'Bathroom renovation',
    'Office renovation',
    'Nov 26, 2026',
    'Dec 25, 2026',
    'bill-a-revision-1',
    'Snapshot v1',
  ])
    expect(html).toContain(value);
});
test('expected receipts remain in a separate section, never added to settled cash', () => {
  const html = ready();
  const top = html.slice(html.indexOf('fg-portfolio-metrics'), html.indexOf('Project accounts'));
  expect(top).toContain('$23,000.00');
  expect(top).not.toContain('$38,000.00');
  expect(top).not.toContain('$15,000.00');
  expect(html.slice(html.indexOf('id="receipts-title"'))).toContain('$15,000.00');
  expect(html).toContain('Not settled cash');
});
test('displays separate obligation shortfall and reserve deficiency plus server capacities without recomputation', () => {
  const data = portfolioFixture();
  if (!data.evaluation.valid) throw new Error('fixture');
  const changed = {
    ...data,
    evaluation: {
      ...data.evaluation,
      funding: {
        ...data.evaluation.funding,
        totalObligationShortfallCents: 123,
        totalReserveDeficiencyCents: 456,
        accounts: data.evaluation.funding.accounts.map((a) => ({
          ...a,
          rawSurplusCents: 789,
          preferredTransferableCapacityCents: 1011,
        })),
      },
    },
  };
  const html = ready(changed);
  expect(html).toContain('Portfolio obligation shortfall');
  expect(html).toContain('$1.23');
  expect(html).toContain('Portfolio reserve deficiency');
  expect(html).toContain('$4.56');
  expect(html).toContain('$7.89');
  expect(html).toContain('$10.11');
});
test('loading and retry states show no financial placeholders or obsolete values', () => {
  const loading = render({ status: 'loading' });
  expect(loading).toContain('Loading portfolio');
  expect(loading).toContain('aria-busy="true"');
  expect(loading).not.toContain('$');
  const failure = render({
    status: 'error',
    error: new ApiError('NETWORK_ERROR', null, 'trace-123'),
  });
  expect(failure).toContain('Retry');
  expect(failure).toContain('trace-123');
  expect(failure).toContain('NETWORK_ERROR');
  expect(failure).not.toContain('$');
});
test('invalid snapshot is explicit and hides financial assessment', () => {
  const html = ready({
    ...portfolioFixture(),
    evaluation: {
      valid: false,
      issues: [{ code: 'MONEY_OVERFLOW', path: 'accounts' }],
      selectionEligibility: 'BLOCKED',
    },
  });
  expect(html).toContain('Financial assessment unavailable');
  expect(html).toContain('MONEY_OVERFLOW');
  expect(html).not.toContain('$');
});
test('empty snapshot has an explicit state without fabricated amounts', () => {
  const data = portfolioFixture();
  const snapshot = {
    ...data.snapshot,
    projects: [],
    accounts: [],
    obligations: [],
    milestones: [],
    dependencies: [],
    expectedReceipts: [],
    evidence: [],
    policy: { ...data.snapshot.policy, reserves: [], transferPermissions: [] },
  };
  const evaluation = evaluateSnapshot(snapshot);
  expect(evaluation.valid).toBe(false);
  const html = ready({ snapshot, evaluation, obligationRevisions: [] });
  expect(html).toContain('No accounts available');
  expect(html).not.toContain('$');
});
test('renders downstream exposure and uncertainty from server results', () => {
  const data = portfolioFixture();
  const snapshot = {
    ...data.snapshot,
    accounts: data.snapshot.accounts.map((a) =>
      a.id === 'A' ? { ...a, settledBalanceCents: 0 } : a,
    ),
    evidence: [
      {
        id: 'pending',
        businessId: 'business-demo',
        matchedObligationId: 'bill-a',
        material: true,
        status: 'PENDING_REVIEW' as const,
      },
    ],
  };
  const changed: PortfolioResponse = { ...data, snapshot, evaluation: evaluateSnapshot(snapshot) };
  const html = ready(changed);
  expect(html).toContain('Evidence awaiting review');
  expect(html).toContain('Potentially affected');
  expect(html).toContain('Affected milestones');
  expect(html).toContain('bill-a');
  expect(html).toContain('not a predicted loss');
});
test('renders source identifiers as text, not executable HTML', () => {
  const data = portfolioFixture();
  const html = ready({
    ...data,
    obligationRevisions: [{ obligationId: 'bill-a', currentRevisionId: '<script>bad()</script>' }],
  });
  expect(html).toContain('&lt;script&gt;');
  expect(html).not.toContain('<script>');
});
test.each([
  [0, '$0.00'],
  [1, '$0.01'],
  [123456, '$1,234.56'],
  [Number.MAX_SAFE_INTEGER, '$90,071,992,547,409.91'],
  [-1, '−$0.01'],
] as const)('formats integer cents %s exactly', (value, expected) =>
  expect(usd(value)).toBe(expected),
);
test('date-only formatting preserves the calendar day and unknown dates', () => {
  expect(dateLabel('2026-11-26')).toBe('Nov 26, 2026');
  expect(dateLabel('2026-12-25')).toBe('Dec 25, 2026');
  expect(dateLabel(null)).toBe('Date unknown');
});
test('labels are scoped to demo business with unknown-ID fallbacks', () => {
  expect(accountLabel('business-demo', 'A')).toBe('Kitchen renovation');
  expect(accountLabel('business-demo', 'unknown')).toBe('Account unknown');
  expect(accountLabel('other', 'A')).toBe('Account A');
});

test.each(['constructor', '__proto__', 'toString'])(
  'unknown account ID %s cannot resolve inherited label properties',
  (id) => {
    expect(accountLabel('business-demo', id)).toBe(`Account ${id}`);
  },
);
