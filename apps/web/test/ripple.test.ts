import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import type { DependencyEdge } from '@funding-guard/domain';
import { RippleMap } from '../src/decisions/RippleMap';
import { portfolioFixture } from './portfolio.fixture';
import { decisionFixture } from './decision.fixture';

test('branching and converging paths preserve typed nodes, exact edge identity and isolated bills', () => {
  const s = portfolioFixture().snapshot;
  const obligation = s.obligations.find(({ id }) => id === 'bill-a')!;
  const milestone = s.milestones[0]!;
  const receipt = s.expectedReceipts[0]!;
  const shared = { businessId: s.businessId, relationship: 'COMPLETION_PREREQUISITE' } as const;
  const dependencies: DependencyEdge[] = [
    ...s.dependencies,
    {
      ...shared,
      id: 'edge-second-bill',
      fromNodeType: 'OBLIGATION',
      toNodeType: 'MILESTONE',
      fromNodeId: 'bill-a2',
      toNodeId: milestone.id,
    },
    {
      ...shared,
      id: 'edge-branch',
      fromNodeType: 'OBLIGATION',
      toNodeType: 'MILESTONE',
      fromNodeId: obligation.id,
      toNodeId: 'milestone-a2',
    },
    {
      ...shared,
      id: 'edge-converge',
      fromNodeType: 'MILESTONE',
      toNodeType: 'RECEIPT',
      fromNodeId: 'milestone-a2',
      toNodeId: receipt.id,
    },
    {
      ...shared,
      id: 'edge-second-receipt',
      fromNodeType: 'MILESTONE',
      toNodeType: 'RECEIPT',
      fromNodeId: 'milestone-a2',
      toNodeId: 'receipt-a2',
    },
  ];
  const d = decisionFixture({
    ...s,
    obligations: [
      ...s.obligations,
      ...['bill-a2', 'bill-a3', 'bill-a4'].map((id) => ({
        ...obligation,
        id,
        outstandingAmountCents: 1000,
      })),
    ],
    milestones: [...s.milestones, { ...milestone, id: 'milestone-a2', name: 'Delivery verified' }],
    expectedReceipts: [...s.expectedReceipts, { ...receipt, id: 'receipt-a2', amountCents: 30000 }],
    dependencies,
  });
  const html = renderToStaticMarkup(
    createElement(RippleMap, { decision: d, alternative: undefined }),
  );
  expect(html).toContain('data-ripple-node="OBLIGATION:bill-a"');
  expect(html).toContain('data-ripple-node="OBLIGATION:bill-a2"');
  expect(html).toContain('Kitchen renovation · Obligation · bill-a4');
  expect(html).toContain('data-ripple-node="RECEIPT:receipt-a2"');
  expect(html).toContain('Overview shows 7 of 8 entities');
  expect(html).toContain('Newly exposed');
  const full = html.split('All recorded paths')[1]!;
  for (const edge of dependencies) expect(full).toContain('data-prerequisite="' + edge.id + '"');
  expect(full).not.toMatch(/data-prerequisite="[^"]*bill-a4/);
});

test('baseline exposure stays labelled previously exposed in the plan map', () => {
  const s = portfolioFixture().snapshot;
  const decision = decisionFixture({
    ...s,
    obligations: s.obligations.map((bill) =>
      bill.id === 'bill-a' ? { ...bill, outstandingAmountCents: 1300000 } : bill,
    ),
  });
  const html = renderToStaticMarkup(createElement(RippleMap, { decision, alternative: undefined }));
  expect(html).toContain('$15,000.00 · Previously exposed');
  expect(html).not.toContain('Newly exposed');
});
