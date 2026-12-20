import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { narrativeResponseSchema } from '@funding-guard/contracts';
import {
  configuredNarrativeProvider,
  injectedNarrativeBedrockProvider,
  narrativeApproval,
} from '../src/application/narrative-bedrock.js';
import {
  intelligenceLedgerDirectory,
  narrativeLedgerDirectory,
  reserveNarrativeAttempt,
} from '../src/application/intelligence-ledger.js';
import { ledgerDirectory } from '../src/application/bedrock.js';
import { createNarrativeRuntime } from '../src/application/narrative-runtime.js';
import type { NarrativeRejectionEvent } from '../src/application/narrative-runtime.js';
import { intelligenceDecision, syntheticIntelligenceCase } from './intelligence.corpus.js';
import { portfolio } from '../../../packages/domain/test/planner.helpers.js';

const kitchen = syntheticIntelligenceCase('revised-kitchen');
const request = { mode: 'BASELINE', expectedSnapshotVersion: kitchen.snapshotVersion };
const live = {
  FINANCIAL_INTELLIGENCE_V2_MODE: 'bedrock',
  INTELLIGENCE_V2_EVALUATION_APPROVAL: narrativeApproval,
};
test('explicit V2 approval and exclusivity are enforced without opening a ledger', () => {
  expect(configuredNarrativeProvider({})).toBeUndefined();
  expect(configuredNarrativeProvider({ FINANCIAL_INTELLIGENCE_MODE: 'mock' })?.origin).toBe('MOCK');
  expect(
    configuredNarrativeProvider({ ...live, FINANCIAL_INTELLIGENCE_V2_MODE: 'disabled' }),
  ).toBeUndefined();
  expect(configuredNarrativeProvider(live)?.origin).toBe('BEDROCK');
  for (const env of [
    { ...live, INTELLIGENCE_V2_EVALUATION_APPROVAL: undefined },
    { ...live, NODE_ENV: 'test' },
    { ...live, CI: 'true' },
  ])
    expect(() => configuredNarrativeProvider(env)).toThrow('Invalid V2');
  for (const env of [
    { ...live, FINANCIAL_INTELLIGENCE_MODE: 'bedrock' },
    { ...live, EVIDENCE_EXTRACTION_MODE: 'bedrock' },
    { FINANCIAL_INTELLIGENCE_MODE: 'bedrock', EVIDENCE_EXTRACTION_MODE: 'bedrock' },
  ])
    expect(() => configuredNarrativeProvider(env)).toThrow('at most one');
  expect(
    new Set([ledgerDirectory, intelligenceLedgerDirectory, narrativeLedgerDirectory]).size,
  ).toBe(3);
});
const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
test('temporary V2 ledger bounds six durable reservations and fails closed', () => {
  const dir = mkdtempSync(join(tmpdir(), 'narrative-v2-test-'));
  dirs.push(dir);
  const held = reserveNarrativeAttempt(dir);
  expect(readdirSync(dir).sort()).toEqual(['attempt-1', 'in-flight']);
  expect(() => reserveNarrativeAttempt(dir)).toThrow();
  held(false);
  for (let i = 1; i < 6; i++) reserveNarrativeAttempt(dir)(false);
  expect(readdirSync(dir)).toHaveLength(6);
  expect(() => reserveNarrativeAttempt(dir)).toThrow('allowance exhausted');
  expect(() => reserveNarrativeAttempt(join(dir, 'absent'))).toThrow();
});
test('uncertain V2 dispatch suspends only its temporary session; missing session never dispatches', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'narrative-v2-suspend-'));
  dirs.push(dir);
  const send = vi.fn(async () => {
    throw new Error('sensitive transport error');
  });
  const run = (path: string) =>
    createNarrativeRuntime()(
      'demo',
      kitchen.id,
      { ...request, mode: 'EXPLAIN' },
      async () => kitchen,
      injectedNarrativeBedrockProvider(send, () => reserveNarrativeAttempt(path)),
    );
  expect((await run(join(dir, 'absent'))).fallbackReason).toBe('PROVIDER_UNAVAILABLE');
  expect(send).not.toHaveBeenCalled();
  expect((await run(dir)).fallbackReason).toBe('PROVIDER_UNAVAILABLE');
  expect(readdirSync(dir).sort()).toEqual(['attempt-1', 'suspended']);
  expect((await run(dir)).fallbackReason).toBe('PROVIDER_UNAVAILABLE');
  expect(send).toHaveBeenCalledTimes(1);
});
test('V2 bounded rejection observer cannot prevent fallback', async () => {
  const observer = vi.fn<(event: NarrativeRejectionEvent) => void>().mockImplementation(() => {
    throw new Error('logger unavailable');
  });
  const response = await createNarrativeRuntime()(
    'demo',
    kitchen.id,
    { ...request, mode: 'EXPLAIN' },
    async () => kitchen,
    {
      origin: 'BEDROCK',
      identity: 'synthetic-invalid',
      async order() {
        return 'private invalid response';
      },
    },
    observer,
  );
  expect(observer.mock.calls).toEqual([
    [{ protocol: 'decision-narrative-v2', origin: 'BEDROCK', reason: 'INVALID_JSON' }],
  ]);
  expect(response).toMatchObject({ origin: 'DETERMINISTIC', fallbackReason: 'INVALID_OUTPUT' });
});

test.each(['objective', 'comparison', 'altered-scope', 'altered-content'] as const)(
  'rejects exact-count warning substitution: %s',
  async (kind) => {
    const response = await createNarrativeRuntime()(
      'demo',
      kitchen.id,
      request,
      async () => kitchen,
    );
    expect(response.mandatoryWarnings.length).toBeGreaterThan(0);
    const mutated = structuredClone(response);
    const warning = mutated.mandatoryWarnings[0]!;
    if (kind === 'objective' || kind === 'comparison') {
      const replacement = mutated.sections.find(
        (c) => c.kind === (kind === 'objective' ? 'OBJECTIVE' : 'COMPARISON'),
      )!;
      mutated.mandatoryWarnings[0] = { ...replacement, mandatory: true };
    } else if (kind === 'altered-scope')
      warning.scope = warning.scope === 'PROPOSAL' ? 'DECISION' : 'PROPOSAL';
    else warning.factPaths = ['unrelated'];
    expect(narrativeResponseSchema.safeParse(mutated).success).toBe(false);
  },
);

test('narrative explicitly distinguishes a newly introduced Kitchen obligation shortfall', async () => {
  const response = await createNarrativeRuntime()('demo', kitchen.id, request, async () => kitchen);
  expect(response.narrative.headline).toBe('The proposal introduces an obligation shortfall');
  const highlight = response.sections.find((c) => c.id === response.narrative.highlightedClaimId)!;
  expect(highlight.text).toContain('Obligation shortfall: USD 0.00 to USD 2,000.00');
  expect(
    response.sections.some((c) =>
      c.text.includes(
        'The transfer is permitted under the recorded movement rules. Simulated selection is blocked.',
      ),
    ),
  ).toBe(true);
  expect(response.sections.some((c) => c.text.includes('ALLOWED, BLOCKED'))).toBe(false);
});

test('worsening a pre-existing shortfall uses existing-shortfall wording', async () => {
  const s = portfolio([
    { balance: 100, bill: 200 },
    { balance: 100, bill: 150 },
  ]);
  const d = intelligenceDecision(s, 'worsened', {
    transfers: [
      { sourceAccountId: 'account-1', destinationAccountId: 'account-0', amountCents: 20 },
    ],
    alternativeDestinationAccountId: null,
  });
  const response = await createNarrativeRuntime()(
    'demo',
    d.id,
    { mode: 'BASELINE', expectedSnapshotVersion: d.snapshotVersion },
    async () => d,
  );
  expect(response.narrative.headline).toBe('The proposal worsens an existing obligation shortfall');
  expect(
    response.sections.find((c) => c.id === response.narrative.highlightedClaimId)?.text,
  ).toContain('Obligation shortfall: USD 0.50 to USD 0.70');
});
test('mixed funding gap reports reserve deficiency separately from obligation shortfall', async () => {
  const s = portfolio([
    { balance: 100, bill: 200 },
    { balance: 100, bill: 50 },
    { balance: 100, bill: 70, hard: 45 },
  ]);
  const d = intelligenceDecision(s, 'mixed', {
    transfers: [
      { sourceAccountId: 'account-1', destinationAccountId: 'account-0', amountCents: 65 },
    ],
    alternativeDestinationAccountId: null,
  });
  const response = await createNarrativeRuntime()(
    'demo',
    d.id,
    { mode: 'BASELINE', expectedSnapshotVersion: d.snapshotVersion },
    async () => d,
  );
  expect(response.narrative.headline).toBe('The proposal introduces an obligation shortfall');
  expect(
    response.sections.find((c) => c.id === response.narrative.highlightedClaimId)?.text,
  ).toContain(
    'Obligation shortfall: USD 0.00 to USD 0.15. Reserve deficiency: USD 0.00 to USD 0.00.',
  );
  expect(
    response.sections.find((c) => c.kind === 'RESIDUAL_GAP' && c.scope === 'PROPOSAL')?.text,
  ).toContain('including USD 0.50 in obligation shortfalls and USD 0.15 in reserve deficiencies');
});
