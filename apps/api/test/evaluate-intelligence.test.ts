import { afterEach, expect, test, vi } from 'vitest';
import type { IntelligenceProvider } from '../src/application/intelligence.js';
import type { IntelligenceTransportEvent } from '../src/application/intelligence-bedrock.js';

const prior = process.argv;
const priorExitCode = process.exitCode;
afterEach(() => {
  process.argv = prior;
  process.exitCode = priorExitCode;
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.doUnmock('../src/application/intelligence-bedrock.js');
  vi.resetModules();
});

test.each([[], ['--case', 'unknown'], ['--case', 'initial', '--case', 'restricted'], ['initial']])(
  'evaluation rejects invalid arguments before provider construction %j',
  async (...args: string[]) => {
    const configure = vi.fn();
    vi.doMock('../src/application/intelligence-bedrock.js', () => ({
      configuredIntelligenceProvider: configure,
    }));
    process.argv = ['node', 'evaluate-intelligence', ...args];
    await expect(import('../scripts/evaluate-intelligence.js')).rejects.toThrow(
      'Supply exactly one --case',
    );
    expect(configure).not.toHaveBeenCalled();
  },
);
test('one synthetic case reports real protocol order, warning preservation and bounded metadata', async () => {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  const order = vi.fn<IntelligenceProvider['order']>();
  vi.doMock('../src/application/intelligence-bedrock.js', () => ({
    configuredIntelligenceProvider: (
      _env: unknown,
      observe: (event: IntelligenceTransportEvent) => void,
    ) => {
      order.mockImplementation(async ({ claims }) => {
        observe({
          requestBytes: 6000,
          inputTokens: 1800,
          outputTokens: 95,
          latencyMs: 120,
          serviceLatencyMs: 90,
          outcome: 'COMPLETE',
          stopReason: 'end_turn',
        });
        return JSON.stringify({
          version: 'decision-intelligence-v1',
          focus: 'PROPOSAL',
          claimIds: [claims.find((c) => c.kind === 'OBJECTIVE')!.id],
        });
      });
      return { origin: 'BEDROCK', identity: 'offline', order };
    },
  }));
  process.argv = ['node', 'evaluate-intelligence', '--case', 'revised-kitchen'];
  await import('../scripts/evaluate-intelligence.js');
  expect(order).toHaveBeenCalledTimes(1);
  expect(JSON.parse(log.mock.calls[0]![0])).toMatchObject({
    case: 'revised-kitchen',
    origin: 'BEDROCK',
    groundedOrderingAccepted: true,
    financialFactsMatchDeterministicBaseline: true,
    mandatoryWarningsPreserved: true,
    selectedClaimIds: [expect.any(String)],
    renderedOrder: expect.any(Array),
    deterministicOrder: expect.any(Array),
    estimatedUsd: (1800 * 1.1 + 95 * 5.5) / 1e6,
    prioritizationRelevance: 'REQUIRES_HUMAN_REVIEW',
  });
});

test('the CLI allows 150 seconds for a cold grammar while the application still aborts at 25 seconds', async () => {
  const { createIntelligenceRuntime } = await import('../src/application/intelligence.js');
  const { syntheticIntelligenceCase } = await import('./intelligence.corpus.js');
  const { deferred } = await import('./intelligence.corpus.js');
  vi.useFakeTimers();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  const started = deferred<AbortSignal>();
  const order = vi.fn<IntelligenceProvider['order']>(async (_input, signal) => {
    started.resolve(signal);
    return new Promise((_resolve, reject) =>
      signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
    );
  });
  const provider: IntelligenceProvider = {
    origin: 'BEDROCK',
    identity: 'offline-cold-start',
    order,
  };
  vi.doMock('../src/application/intelligence-bedrock.js', () => ({
    configuredIntelligenceProvider: () => provider,
  }));
  process.argv = ['node', 'evaluate-intelligence', '--case', 'initial'];
  const cli = import('../scripts/evaluate-intelligence.js');
  const cliSignal = await started.promise;
  const decision = syntheticIntelligenceCase('initial');
  const application = createIntelligenceRuntime()(
    'business-demo',
    decision.id,
    { expectedSnapshotVersion: decision.snapshotVersion },
    async () => decision,
    provider,
  );
  await vi.advanceTimersByTimeAsync(25_000);
  expect(await application).toMatchObject({
    origin: 'DETERMINISTIC',
    fallbackReason: 'PROVIDER_TIMEOUT',
  });
  expect(order.mock.calls[1]![1].aborted).toBe(true);
  expect(cliSignal.aborted).toBe(false);
  await vi.advanceTimersByTimeAsync(124_999);
  expect(cliSignal.aborted).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  expect(cliSignal.aborted).toBe(true);
  await cli;
  expect(process.exitCode).toBe(1);
  expect(order).toHaveBeenCalledTimes(2);
});
