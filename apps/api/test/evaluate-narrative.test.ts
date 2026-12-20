import { afterEach, expect, test, vi } from 'vitest';
import { mockNarrativeProvider } from '../src/application/narrative-runtime.js';
import type { NarrativeProvider } from '../src/application/narrative-runtime.js';
import type { IntelligenceTransportEvent } from '../src/application/intelligence-bedrock.js';

const argv = process.argv;
const exitCode = process.exitCode;
afterEach(() => {
  process.argv = argv;
  process.exitCode = exitCode;
  vi.doUnmock('../src/application/narrative-bedrock.js');
  vi.restoreAllMocks();
  vi.resetModules();
});
test.each([[], ['--case', 'not-a-case'], ['--case', 'initial', '--case', 'restricted']])(
  'runner rejects invalid arguments before provider construction: %j',
  async (...args: string[]) => {
    const config = vi.fn();
    vi.doMock('../src/application/narrative-bedrock.js', () => ({
      configuredNarrativeProvider: config,
    }));
    process.argv = ['node', 'evaluate-narrative', ...args];
    await expect(import('../scripts/evaluate-narrative.js')).rejects.toThrow(
      'Supply exactly one --case',
    );
    expect(config).not.toHaveBeenCalled();
  },
);
test.each([true, false])(
  'runner uses one request and reports safe results, accepted=%s',
  async (accepts) => {
    const output = vi.spyOn(console, 'log').mockImplementation(() => {});
    const order = vi.fn<NarrativeProvider['order']>();
    vi.doMock('../src/application/narrative-bedrock.js', () => ({
      configuredNarrativeProvider: (
        _env: unknown,
        observe: (event: IntelligenceTransportEvent) => void,
      ) => {
        order.mockImplementation(async (input, signal) => {
          observe({
            requestBytes: 3410,
            inputTokens: 1000,
            outputTokens: 60,
            latencyMs: 500,
            serviceLatencyMs: 300,
            outcome: 'COMPLETE',
            stopReason: 'end_turn',
          });
          return accepts
            ? mockNarrativeProvider.order(input, signal)
            : 'arbitrary raw rejected output';
        });
        return { origin: 'BEDROCK', identity: 'synthetic', order };
      },
    }));
    process.argv = ['node', 'evaluate-narrative', '--case', 'revised-kitchen'];
    await import('../scripts/evaluate-narrative.js');
    expect(order).toHaveBeenCalledTimes(1);
    const log = output.mock.calls[0]![0];
    expect(log).not.toContain('arbitrary raw');
    expect(JSON.parse(log)).toMatchObject({
      case: 'revised-kitchen',
      groundedNarrativeAccepted: accepts,
      authoritativeFactsEqual: true,
      mandatoryWarningsEqual: true,
      emphasis: accepts ? 'RECEIPT_EXPOSURE' : 'OBLIGATION_SHORTFALL',
      deterministicEmphasis: 'OBLIGATION_SHORTFALL',
      emphasisChanged: accepts,
      dependencyAttribution: { scope: 'PROPOSAL' },
      reviewCoverage: { mandatory: true },
      rejectionReason: accepts ? null : 'INVALID_JSON',
      transport: {
        requestBytes: 3410,
        inputTokens: 1000,
        outputTokens: 60,
        stopReason: 'end_turn',
      },
      estimatedUsd: 0.00143,
    });
    if (!accepts) expect(process.exitCode).toBe(1);
  },
);
