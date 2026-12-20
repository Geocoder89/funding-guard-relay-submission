import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test, vi } from 'vitest';
import { intelligenceResponseVersion } from '@funding-guard/contracts';
import type { IntelligenceResponse } from '@funding-guard/contracts';
import { comparisonOptions, fetchIntelligence } from '../src/api/intelligence';
import { ApiError } from '../src/api/client';
import { IntelligenceContent, IntelligencePanel } from '../src/decisions/Intelligence';
import { createIntelligenceRequest } from '../src/decisions/intelligence-request';
import { decisionFixture } from './decision.fixture';

function fixture() {
  const decision = decisionFixture();
  const { id, snapshotVersion, policyVersion, engineVersion, asOf, horizonEnd } = decision;
  const section = {
    id: 'a'.repeat(64),
    kind: 'OBJECTIVE',
    scope: 'PROPOSAL',
    planId: null,
    factPaths: ['proposal'],
    mandatory: true,
    text: 'Funding assessment unavailable.',
  } as const;
  const response: IntelligenceResponse = {
    decisionId: id,
    snapshotVersion,
    comparisonPlanId: null,
    version: intelligenceResponseVersion,
    origin: 'DETERMINISTIC',
    focus: null,
    sections: [{ ...section, factPaths: [...section.factPaths] }],
    mandatoryWarnings: [],
    limitations: ['Account gaps do not allocate unpaid amounts to individual obligations.'],
    fallbackReason: 'PROVIDER_DISABLED',
    facts: {
      decisionId: id,
      snapshotVersion,
      policyVersion,
      engineVersion,
      asOf,
      horizonEnd,
      currency: 'USD',
      objectiveAccountId: null,
      invalidAlternativeIssues: [],
      proposal: { valid: false, planId: null, selectionEligibility: 'BLOCKED', issues: [] },
      comparison: null,
      alternatives: null,
      pendingEvidence: [],
    },
  };
  return { decision, response };
}
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'X-Correlation-Id': 'intelligence-reference' },
  });
const signal = () => new AbortController().signal;

test('only the explicit request dispatches and sends the exact saved decision and canonical comparison', async () => {
  const { response } = fixture();
  const decision = decisionFixture();
  decision.results.plans[0]!.id = 'b'.repeat(64);
  const choice = comparisonOptions(decision)[0]!;
  expect(choice).toEqual({ id: 'b'.repeat(64), rank: 1 });
  const payload = {
    ...response,
    comparisonPlanId: choice.id,
    facts: {
      ...response.facts,
      comparison: {
        plan: { ...response.facts.proposal, planId: choice.id },
        fundedAmountCents: 400000,
        residualTargetGapCents: 0,
        softReserveConsumption: [],
        incrementalSoftReserveConsumptionCents: 0,
      },
    },
  };
  // Use a structurally valid comparison projection supplied by a test response.
  const plan = decision.results.original;
  if (!plan.valid || !plan.postTransfer || !plan.postTransferExposure)
    throw new Error('Invalid fixture');
  const funding = (f: typeof plan.baseline) => ({
    totalFundingGapCents: f.totalFundingGapCents,
    totalObligationShortfallCents: f.totalObligationShortfallCents,
    totalReserveDeficiencyCents: f.totalReserveDeficiencyCents,
    accounts: f.accounts.map((a) => ({
      accountId: a.accountId,
      fundingGapCents: a.fundingGapCents,
      obligationShortfallCents: a.obligationShortfallCents,
      reserveDeficiencyCents: a.reserveDeficiencyCents,
      includedObligationIds: a.includedObligationIds,
    })),
  });
  const exposure = {
    potentiallyAffectedObligationIds: [],
    affectedMilestoneIds: [],
    receipts: { receiptIds: [], totalAmountCents: 0 },
    receiptDetails: [],
    dependencies: [],
  };
  const {
    movement,
    selectionEligibility,
    transfers,
    gapChanges,
    findings,
    evidence,
    exposureChanges,
  } = plan;
  const comparisonPlan = {
    valid: true,
    planId: choice.id,
    movement,
    selectionEligibility,
    transfers,
    gapChanges,
    findings,
    evidence,
    funding: plan.funding,
    baseline: funding(plan.baseline),
    postTransfer: funding(plan.postTransfer),
    baselineExposure: exposure,
    postTransferExposure: exposure,
    exposureChanges,
  };
  const wire = {
    ...payload,
    facts: { ...payload.facts, comparison: { ...payload.facts.comparison, plan: comparisonPlan } },
  };
  const fetcher = vi.fn<typeof fetch>(async () => reply(wire));
  const state = createIntelligenceRequest((s) =>
    fetchIntelligence(decision, choice.id, s, fetcher),
  );
  expect(fetcher).not.toHaveBeenCalled();
  expect(state.getSnapshot()).toEqual({ phase: 'idle' });
  const pending = state.request();
  expect(state.getSnapshot()).toEqual({ phase: 'loading' });
  await state.request();
  await pending;
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(fetcher).toHaveBeenCalledWith(
    '/api/decisions/saved-decision/intelligence',
    expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({
        expectedSnapshotVersion: decision.snapshotVersion,
        comparisonPlanId: choice.id,
      }),
    }),
  );
  expect(state.getSnapshot().phase).toBe('ready');
});

test.each(['malformed', 'other-decision', 'version', 'comparison', 'policy', 'engine'])(
  'rejects %s responses with correlation intact',
  async (kind) => {
    const { decision, response } = fixture();
    const wire = structuredClone(response);
    if (kind === 'other-decision') wire.decisionId = wire.facts.decisionId = 'other';
    if (kind === 'version') wire.snapshotVersion = wire.facts.snapshotVersion = 2;
    if (kind === 'comparison') wire.comparisonPlanId = 'c'.repeat(64);
    if (kind === 'policy') wire.facts.policyVersion++;
    if (kind === 'engine') wire.facts.engineVersion = 'obsolete';
    await expect(
      fetchIntelligence(decision, null, signal(), async () =>
        reply(kind === 'malformed' ? { ...wire, prompt: 'invalid' } : wire),
      ),
    ).rejects.toMatchObject({ code: 'INVALID_RESPONSE', correlationId: 'intelligence-reference' });
  },
);

test('aborted obsolete requests remain ignored when a newer request resolves first', async () => {
  const { response } = fixture();
  let first!: (value: IntelligenceResponse) => void;
  const obsolete = new Promise<IntelligenceResponse>((r) => {
    first = r;
  });
  const load = vi
    .fn<(signal: AbortSignal) => Promise<IntelligenceResponse>>()
    .mockReturnValueOnce(obsolete)
    .mockResolvedValueOnce(response);
  const state = createIntelligenceRequest(load);
  const a = state.request();
  state.cancel();
  expect(load.mock.calls[0]![0].aborted).toBe(true);
  expect(state.getSnapshot().phase).toBe('idle');
  await state.request();
  first({ ...response, decisionId: 'obsolete' });
  await a;
  expect(state.getSnapshot()).toEqual({ phase: 'ready', response });
});

test('a failed request leaves the decision as-is and can be retried', async () => {
  const { response } = fixture();
  const error = new ApiError('NETWORK_ERROR');
  const state = createIntelligenceRequest(
    vi.fn().mockRejectedValueOnce(error).mockResolvedValueOnce(response),
  );
  await state.request();
  expect(state.getSnapshot()).toEqual({ phase: 'error', error });
  await state.request();
  expect(state.getSnapshot()).toEqual({ phase: 'ready', response });
});

test('stale snapshot removes the request control; initial render stays opt-in', () => {
  const { decision } = fixture();
  const render = (version: number) =>
    renderToStaticMarkup(createElement(IntelligencePanel, { decision, currentVersion: version }));
  expect(render(decision.snapshotVersion)).toContain('Explain this decision');
  expect(render(decision.snapshotVersion + 1)).not.toContain('Explain this decision');
  expect(render(decision.snapshotVersion + 1)).toContain('saved decision is stale');
  expect(render(decision.snapshotVersion - 1)).toContain('Explain this decision');
});

test.each(['MOCK', 'BEDROCK', 'DETERMINISTIC'] as const)(
  'origin label is honest for %s',
  (origin) => {
    const { decision, response } = fixture();
    const value: IntelligenceResponse =
      origin !== 'DETERMINISTIC'
        ? { ...response, origin, focus: 'PROPOSAL', fallbackReason: null }
        : response;
    const html = renderToStaticMarkup(
      createElement(IntelligenceContent, { decision, response: value }),
    );
    expect(html).toContain(
      origin === 'MOCK'
        ? 'Offline mock intelligence'
        : origin === 'BEDROCK'
          ? 'Bedrock-prioritized intelligence'
          : 'Deterministic analysis',
    );
    if (origin !== 'BEDROCK') expect(html).not.toContain('Bedrock');
    expect(html).not.toContain('Record simulated');
  },
);

test('selection invalidation removes the intelligence request subtree even at the same portfolio version', () => {
  const { decision } = fixture();
  const html = renderToStaticMarkup(
    createElement(IntelligencePanel, {
      decision,
      currentVersion: decision.snapshotVersion,
      invalidated: true,
    }),
  );
  expect(html).toContain('saved decision is stale or incompatible');
  expect(html).not.toContain('Explain this decision');
  expect(html).not.toContain('Saved financial explanation');
});

test.each(['valid', 'stale', 'wrong comparison', 'unsafe baseline'] as const)(
  'V2 public response and correlation: %s',
  async (variant) => {
    const { decision, response } = fixture();
    const { fetchNarrative } = await import('../src/api/intelligence');
    const { narrativeResponseVersion } = await import('@funding-guard/contracts');
    const { focus: _focus, ...v1 } = response;
    expect(_focus).toBeNull();
    const id = response.sections[0]!.id;
    const wire = {
      ...v1,
      version: narrativeResponseVersion,
      fallbackReason: null,
      narrative: {
        emphasis: 'FUNDING_OUTCOME',
        headline: 'What this funding decision achieves',
        highlightedClaimId: id,
        objectiveClaimId: id,
        dependencyClaimId: null,
        dependencyEdgeIds: [],
        comparisonClaimId: null,
        reviewClaimId: null,
      },
    };
    if (variant === 'stale') wire.snapshotVersion = wire.facts.snapshotVersion = 2;
    if (variant === 'wrong comparison') wire.comparisonPlanId = 'c'.repeat(64);
    const answer = fetchNarrative(decision, null, 'BASELINE', signal(), async () =>
      reply(variant === 'unsafe baseline' ? { ...wire, origin: 'MOCK' } : wire),
    );
    if (variant === 'valid') {
      const parsed = await answer;
      expect(parsed.narrative.headline).toBe(wire.narrative.headline);
      const html = renderToStaticMarkup(
        createElement(IntelligenceContent, { decision, response: parsed }),
      );
      expect(html).toContain(wire.narrative.headline);
    } else
      await expect(answer).rejects.toMatchObject({
        code: 'INVALID_RESPONSE',
        correlationId: 'intelligence-reference',
      });
  },
);

test.each([
  ['BASELINE', 'RULE_BASED', 'Rule-based analysis'],
  ['MOCK', 'MOCK', 'Offline mock intelligence'],
  ['BEDROCK', 'BEDROCK', 'Bedrock-prioritized intelligence'],
  ['DISABLED', 'DISABLED', 'AI disabled · Rule-based analysis'],
  ['FALLBACK', 'FALLBACK', 'Deterministic fallback'],
  ['UNAVAILABLE', 'FALLBACK', 'Deterministic fallback'],
] as const)(
  'compact intelligence keeps the grounded highlighted claim, review and origin: %s',
  async (variant, badge, label) => {
    const { createNarrativeRuntime, mockNarrativeProvider } =
      await import('../../api/src/application/narrative-runtime');
    const { syntheticIntelligenceCase } = await import('../../api/test/intelligence.corpus');
    const decision = syntheticIntelligenceCase('revised-kitchen');
    const provider =
      variant === 'BASELINE' || variant === 'DISABLED'
        ? undefined
        : variant === 'BEDROCK'
          ? { ...mockNarrativeProvider, origin: 'BEDROCK' as const }
          : variant === 'MOCK'
            ? mockNarrativeProvider
            : {
                ...mockNarrativeProvider,
                async order() {
                  if (variant === 'UNAVAILABLE') throw new Error('offline provider unavailable');
                  return 'invalid response';
                },
              };
    const response = await createNarrativeRuntime()(
      decision.inputs.snapshot.businessId,
      decision.id,
      {
        expectedSnapshotVersion: decision.snapshotVersion,
        mode: variant === 'BASELINE' ? 'BASELINE' : 'EXPLAIN',
      },
      async () => decision,
      provider,
    );
    const html = renderToStaticMarkup(
      createElement(IntelligenceContent, { decision, response, compact: true }),
    );
    const visible = html.split('<details>')[0]!;
    expect(visible).toContain('Key finding');
    expect(visible).toContain('Review priority');
    expect(visible).toContain(`data-origin="${badge}"`);
    expect(visible).toContain(label);
    expect(visible).toContain(
      'AI prioritizes validated findings. Calculations and selection rules are deterministic.',
    );
    expect(visible).toContain(
      variant === 'MOCK' || variant === 'BEDROCK' ? 'expected receipts' : 'shortfall',
    );
    expect(visible).not.toContain('live inference');
    if (variant === 'FALLBACK') expect(visible).toContain('ordering could not be validated');
    if (variant === 'UNAVAILABLE') expect(visible).toContain('provider is unavailable');
    expect(html).toContain('Supporting claims and full warnings');
    for (const warning of response.mandatoryWarnings) {
      const escaped = renderToStaticMarkup(createElement('span', null, warning.text)).slice(6, -7);
      expect(html.split('<details>')[1]).toContain(escaped);
    }
  },
);

test('an alternatives-only brief describes the funded option, independently of the empty proposal diagnostic', async () => {
  const { createNarrativeRuntime } = await import('../../api/src/application/narrative-runtime');
  const { intelligenceDecision } = await import('../../api/test/intelligence.corpus');
  const { portfolioFixture } = await import('./portfolio.fixture');
  const decision = intelligenceDecision(portfolioFixture().snapshot, 'alternatives-only', {
    transfers: [],
    alternativeDestinationAccountId: 'B',
  });
  const response = await createNarrativeRuntime()(
    decision.inputs.snapshot.businessId,
    decision.id,
    { expectedSnapshotVersion: decision.snapshotVersion, mode: 'BASELINE' },
    async () => decision,
  );
  const html = renderToStaticMarkup(
    createElement(IntelligenceContent, { decision, response, compact: true }),
  );
  const visible = html.split('<details>')[0]!;
  expect(visible).toContain('What this funding search found');
  expect(visible).toContain('The stored option covers');
  expect(visible).not.toContain('could not be evaluated');
});

test('material evidence can be the visible review priority without repeating an identical highlighted claim', async () => {
  const { createNarrativeRuntime } = await import('../../api/src/application/narrative-runtime');
  const { syntheticIntelligenceCase } = await import('../../api/test/intelligence.corpus');
  const decision = syntheticIntelligenceCase('pending-evidence');
  const response = await createNarrativeRuntime()(
    decision.inputs.snapshot.businessId,
    decision.id,
    { expectedSnapshotVersion: decision.snapshotVersion, mode: 'BASELINE' },
    async () => decision,
  );
  expect(response.narrative.emphasis).toBe('MATERIAL_EVIDENCE');
  const html = renderToStaticMarkup(
    createElement(IntelligenceContent, { decision, response, compact: true }),
  );
  const visible = html.split('<details>')[0]!;
  const evidenceWarning = 'Unresolved material evidence blocks selection. A human must review it.';
  expect(visible.split(evidenceWarning)).toHaveLength(2);
  expect(html).toContain('Supporting claims and full warnings');
});

test('the compact disclosure keeps exact warnings and claims without rendering a second comparison', async () => {
  const { createNarrativeRuntime, mockNarrativeProvider } =
    await import('../../api/src/application/narrative-runtime');
  const { syntheticIntelligenceCase } = await import('../../api/test/intelligence.corpus');
  const decision = syntheticIntelligenceCase('restricted');
  const response = await createNarrativeRuntime()(
    decision.inputs.snapshot.businessId,
    decision.id,
    { expectedSnapshotVersion: decision.snapshotVersion, mode: 'EXPLAIN' },
    async () => decision,
    mockNarrativeProvider,
  );
  const html = renderToStaticMarkup(
    createElement(IntelligenceContent, { decision, response, compact: true }),
  );
  const [brief, detail] = html.split('<summary>Supporting claims and full warnings</summary>');
  expect(brief).toContain('Offline mock intelligence');
  expect(brief).toContain('Key finding');
  expect(detail).toContain('Mandatory warnings');
  expect(detail).toContain('Donor restrictions');
  expect(detail).toContain('Technical finding codes');
  expect(detail).toContain('Recorded dependencies');
  expect(detail).toContain('Analysis limitations');
  expect(detail).not.toContain('fg-intelligence-compare');
  expect(detail).not.toContain('fg-intelligence-summary');
  expect(detail).not.toContain('fg-intelligence-origin');
  for (const { text } of [...response.mandatoryWarnings, ...response.sections]) {
    const exact = renderToStaticMarkup(createElement('span', null, text)).slice(6, -7);
    expect(detail).toContain(exact);
  }
});

test('the compact AI control is named and opt-in, with trust text linked to the action', () => {
  const { decision } = fixture();
  const html = renderToStaticMarkup(
    createElement(IntelligencePanel, {
      decision,
      currentVersion: decision.snapshotVersion,
      compact: true,
    }),
  );
  expect(html).toContain('Decision intelligence');
  expect(html).toContain('fg-ai-sparkle');
  expect(html).toContain('Explain with AI');
  expect(html).toContain('aria-describedby="fg-intelligence-trust"');
  expect(html).toContain('Calculations and selection rules are deterministic.');
  expect(html).not.toContain('Bedrock-prioritized intelligence');
  const stale = renderToStaticMarkup(
    createElement(IntelligencePanel, {
      decision,
      currentVersion: decision.snapshotVersion + 1,
      compact: true,
    }),
  );
  expect(stale).not.toContain('Explain with AI');
});

test('the hosted browser deadline permits a response after cold grammar compilation', async () => {
  const { hostedLiveDeadlines } = await import('@funding-guard/contracts');
  vi.useFakeTimers();
  try {
    const load = (signal: AbortSignal) =>
      new Promise<string>((resolve) => {
        setTimeout(() => resolve(signal.aborted ? 'aborted' : 'ready'), 100_000);
      });
    const ordinary = createIntelligenceRequest(load);
    const hosted = createIntelligenceRequest(load, hostedLiveDeadlines.browser);
    const calls = [ordinary.request(), hosted.request()];
    await vi.advanceTimersByTimeAsync(35_000);
    expect(ordinary.getSnapshot()).toMatchObject({ phase: 'error' });
    expect(hosted.getSnapshot()).toEqual({ phase: 'loading' });
    await vi.advanceTimersByTimeAsync(65_000);
    await Promise.all(calls);
    expect(hosted.getSnapshot()).toEqual({ phase: 'ready', response: 'ready' });
  } finally {
    vi.useRealTimers();
  }
});
