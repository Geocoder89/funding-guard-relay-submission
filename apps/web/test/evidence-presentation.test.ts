import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import type { EvidenceResponse } from '@funding-guard/contracts';
import { EvidenceRecord, outstandingDifference } from '../src/evidence/EvidenceRecord';
import { ReviewForm } from '../src/evidence/Evidence';
import { createEvidenceMutationStore } from '../src/evidence/store';
import { confirmedFixture, evidenceFixture } from './evidence.fixture';
import { portfolioFixture } from './portfolio.fixture';

test('compares the reported outstanding amount against the current matching USD obligation', () => {
  const evidence = evidenceFixture();
  const portfolio = portfolioFixture();
  expect(outstandingDifference(evidence, portfolio)).toBe(200000);
  const html = renderToStaticMarkup(createElement(EvidenceRecord, { evidence, portfolio }));
  expect(html).toContain('+$2,000.00');
  expect(html).toContain('Against current verified balance');
  expect(html).toContain('Simulated selection is blocked');
});

test.each<Partial<EvidenceResponse['observation']>>([
  { amountMeaning: 'INVOICE_TOTAL' },
  { amountMeaning: 'CHANGE' },
  { currency: 'CAD' },
  { currency: null },
  { amountCents: null },
  { candidateObligationId: null },
  { candidateObligationId: 'bill-b' },
])('withholds financial differences for unsupported observation %o', (patch) => {
  const evidence = evidenceFixture();
  Object.assign(evidence.observation, patch);
  expect(outstandingDifference(evidence, portfolioFixture())).toBeNull();
});

test('withholds financial differences without a current matched obligation', () => {
  const evidence = evidenceFixture();
  expect(outstandingDifference(evidence, null)).toBeNull();
  expect(
    outstandingDifference({ ...evidence, matchedObligationId: null }, portfolioFixture()),
  ).toBeNull();
});

test('confirmed history shows the human correction and resulting revision beside current values', () => {
  const evidence = confirmedFixture();
  const html = renderToStaticMarkup(
    createElement(EvidenceRecord, {
      evidence,
      portfolio: portfolioFixture(),
      action: 'Return to Funding decisions',
    }),
  );
  expect(html).toContain('Human-verified $10,000.00');
  expect(html).toContain('Verified revision revision-2');
  expect(html).toContain('Reassess explicitly');
  expect(html).toContain('Return to Funding decisions');
  expect(html).toContain(evidence.originalText);
});

test('a matched manual record still requires independent target and correction entry', () => {
  const html = renderToStaticMarkup(
    createElement(ReviewForm, {
      evidence: evidenceFixture(),
      portfolio: portfolioFixture(),
      store: createEvidenceMutationStore(),
      disabled: false,
    }),
  );
  expect(html).toContain('<option value="" selected="">Choose existing open obligation</option>');
  expect(html).toContain('value="bill-a"');
  expect(html).not.toContain('checked=""');
  expect(html).not.toMatch(/value="(?:10000|2026-12-01)"/);
});

test('evidence shows a readable UTC timestamp while retaining exact input provenance', () => {
  const evidence = { ...evidenceFixture(), observedAt: '2026-11-26T07:15:03.123-05:00' };
  const html = renderToStaticMarkup(
    createElement(EvidenceRecord, { evidence, portfolio: portfolioFixture() }),
  );
  expect(html).toContain('Nov 26, 2026, 12:15 PM UTC');
  expect(html).toContain(
    `<dt>Original observed timestamp</dt><dd><time dateTime="${evidence.observedAt}">${evidence.observedAt}</time>`,
  );
});

test.each([null, 'serving-model-recorded'] as const)(
  'confirmed provenance separates configured profile from the provider-reported model %s',
  (model) => {
    const evidence: EvidenceResponse = {
      ...confirmedFixture(),
      extraction: {
        rawOutput: '{"version":"captured","original":"<source>"}',
        metadata: {
          origin: 'BEDROCK',
          configuredProfile: 'us.synthetic-configured-profile-identifier',
          model,
          promptVersion: 'source-report-v4',
          schemaVersion: 'observation-excerpts-v2',
          expectedSnapshotVersion: 1,
          startedAt: '2026-12-02T12:00:00.123Z',
          finishedAt: '2026-12-02T12:00:01.357Z',
          latencyMs: 1234,
          inputTokens: 113,
          outputTokens: 27,
          outcome: 'EXTRACTED',
          findings: ['SYNTHETIC_FINDING'],
          validated: null,
        },
      },
    };
    const html = renderToStaticMarkup(
      createElement(EvidenceRecord, { evidence, portfolio: portfolioFixture() }),
    );
    const audit = html.slice(html.indexOf('fg-evidence-provenance'));
    for (const field of [
      'Extraction details',
      'Human verification details',
      'Technical audit trail',
      'Stored provider origin</dt><dd>Amazon Bedrock',
      'Configured model or inference profile</dt><dd><code>us.synthetic-configured-profile-identifier',
      model
        ? `Provider-reported serving model</dt><dd><code>${model}`
        : 'Provider-reported serving model</dt><dd>Unavailable',
      'Review status</dt><dd>Confirmed',
      'Verified outstanding balance</dt><dd>$10,000.00 USD',
      'Extraction duration</dt><dd>1234 ms',
      'Input tokens</dt><dd>113',
      'Output tokens</dt><dd>27',
      'Evidence ID</dt><dd><code>evidence-1',
      'Verified obligation</dt><dd><code>bill-a',
      'Resulting revision</dt><dd><code>revision-2',
      'Compared revision</dt><dd><code>bill-a-revision-1',
      evidence.recordedAt,
      evidence.reviewedAt!,
      '2026-12-02T12:00:00.123Z',
      '2026-12-02T12:00:01.357Z',
      'source-report-v4',
      'observation-excerpts-v2',
      'SYNTHETIC_FINDING',
      'Original provider output',
      '&lt;source&gt;',
    ])
      expect(audit).toContain(field);
    expect(audit).not.toContain('fresh invocation');
  },
);

test('dismissed manual evidence retains the review reason and exact source without a correction', () => {
  const evidence: EvidenceResponse = {
    ...evidenceFixture(),
    status: 'DISMISSED',
    reviewedAt: '2026-12-02T12:01:00.001Z',
    reviewReason: 'Supplier withdrew the observation.',
    humanCorrections: {
      action: 'DISMISS',
      expectedSnapshotVersion: 2,
      expectedRevisionId: 'bill-a-revision-1',
      reason: 'Supplier withdrew the observation.',
    },
  };
  const html = renderToStaticMarkup(createElement(EvidenceRecord, { evidence, portfolio: null }));
  expect(html).toContain('Manual observation. No extraction metadata recorded.');
  expect(html).toContain('Review status</dt><dd>Dismissed');
  expect(html).toContain('Supplier withdrew the observation.');
  expect(html).toContain(evidence.reviewedAt!);
  expect(html).toContain(evidence.observation.excerpt!);
  expect(html).not.toContain('Verified outstanding balance');
});
