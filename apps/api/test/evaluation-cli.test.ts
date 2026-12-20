import type * as BedrockModule from '../src/application/bedrock.js';
import { afterEach, expect, test, vi } from 'vitest';
import { candidate, excerptOutput, liveKitchenRaw } from './extraction.corpus.js';

const raw = excerptOutput(candidate('fabricated excerpt'));
afterEach(() => {
  vi.doUnmock('../src/application/bedrock.js');
  vi.restoreAllMocks();
  vi.resetModules();
});

test.each([false, true])(
  'synthetic CLI failure exposes raw diagnostics only with explicit flag (%s)',
  async (enabled) => {
    const prior = process.argv;
    const stdout = vi.spyOn(console, 'log').mockImplementation(() => {});
    const stderr = vi.spyOn(console, 'error').mockImplementation(() => {});
    const infer = vi.fn(async () => ({ raw, model: null, inputTokens: 21, outputTokens: 10 }));
    vi.doMock('../src/application/bedrock.js', () => ({
      configuredProvider: () => ({ origin: 'BEDROCK', infer }),
    }));
    try {
      process.argv = [
        'node',
        'evaluate-bedrock',
        'initialize',
        ...(enabled ? ['--synthetic-failure-diagnostics'] : []),
      ];
      await expect(import('../scripts/evaluate-bedrock.js')).rejects.toThrow(
        'Evaluation stopped at clear',
      );
      expect(infer).toHaveBeenCalledTimes(1);
      expect(stdout.mock.calls[0]?.[0]).not.toContain('fabricated excerpt');
      if (enabled)
        expect(JSON.parse(stderr.mock.calls[0]![0])).toEqual({
          caseId: 'clear',
          rawOutput: raw,
          spanDiagnostics: [
            { candidateIndex: 0, excerptIndex: 0, status: 'missing', start: null, end: null },
          ],
        });
      else expect(stderr).not.toHaveBeenCalled();
    } finally {
      process.argv = prior;
    }
  },
);

test('initialization replay reports the original text mismatch and all seven normalized matches', async () => {
  const prior = process.argv;
  const stdout = vi.spyOn(console, 'log').mockImplementation(() => {});
  const deadline = vi.spyOn(AbortSignal, 'timeout');
  vi.doMock('../src/application/bedrock.js', () => ({
    configuredProvider: () => ({
      origin: 'BEDROCK',
      infer: async () => ({
        raw: liveKitchenRaw,
        model: null,
        inputTokens: 995,
        outputTokens: 139,
      }),
    }),
  }));
  try {
    process.argv = ['node', 'evaluate-bedrock', 'initialize'];
    await import('../scripts/evaluate-bedrock.js');
    expect(deadline).toHaveBeenCalledExactlyOnceWith(120000);
    const report = JSON.parse(stdout.mock.calls[0]![0]);
    const matches = {
      candidateObligationId: true,
      candidateProjectId: true,
      reportedAmountText: true,
      amountCents: true,
      amountMeaning: true,
      currency: true,
      dueDate: true,
    };
    expect(report).toMatchObject({
      outcome: 'EXTRACTED',
      unexpectedCandidates: 0,
      spansValid: true,
      rawFieldMatches: [{ ...matches, reportedAmountText: false }],
      normalizedFieldMatches: [matches],
    });
  } finally {
    process.argv = prior;
  }
});

test.each([
  ['evaluate', '--case', 'unknown'],
  ['evaluate', '--case'],
  ['initialize', '--case', 'clear'],
  ['evaluate', '--case', 'clear', '--case', 'payment'],
  ['evaluate', '--synthetic-failure-diagnostics', '--synthetic-failure-diagnostics'],
  ['evaluate', '--case', 'clear', 'arbitrary source text'],
  ['evaluate', '--cold-start'],
  ['initialize', '--cold-start'],
  ['evaluate', '--case', 'clear', '--cold-start', '--cold-start'],
  ['evaluate', '--case', 'unknown', '--cold-start'],
  ['evaluate', '--case', '--cold-start'],
  ['evaluate', '--case', 'clear', '--cold-start=120000'],
  ['evaluate', '--case', 'clear', '--cold-start', '--case', 'payment'],
])('invalid arguments reject before provider construction: %j', async (...args) => {
  const prior = process.argv;
  const configuredProvider = vi.fn();
  vi.doMock('../src/application/bedrock.js', () => ({ configuredProvider }));
  try {
    process.argv = ['node', 'evaluate-bedrock', ...args];
    await expect(import('../scripts/evaluate-bedrock.js')).rejects.toThrow(/option|case ID/);
    expect(configuredProvider).not.toHaveBeenCalled();
  } finally {
    process.argv = prior;
  }
});

test.each(['correct', 'recovered capture', 'missing candidate', 'incorrect field'])(
  'targeted total-and-balance checks labelled observations once: %s',
  async (variant) => {
    const { balanceReport, balanceSource } = await import('./extraction.corpus.js');
    const raw = JSON.parse(balanceReport(variant !== 'recovered capture', true));
    if (variant === 'missing candidate') raw.candidates.pop();
    if (variant === 'incorrect field') raw.candidates[1].dueDate = null;
    const infer = vi.fn(async () => ({
      raw: JSON.stringify(raw),
      model: null,
      inputTokens: 100,
      outputTokens: 60,
    }));
    vi.doMock('../src/application/bedrock.js', () => ({
      configuredProvider: () => ({ origin: 'BEDROCK', infer }),
    }));
    const prior = process.argv;
    const stdout = vi.spyOn(console, 'log').mockImplementation(() => {});
    const deadline = vi.spyOn(AbortSignal, 'timeout');
    try {
      process.argv = ['node', 'evaluate-bedrock', 'evaluate', '--case', 'total-and-balance'];
      const run = import('../scripts/evaluate-bedrock.js');
      if (variant === 'correct' || variant === 'recovered capture') await run;
      else await expect(run).rejects.toThrow('Evaluation stopped at total-and-balance');
      expect(infer).toHaveBeenCalledTimes(1);
      expect(infer).toHaveBeenCalledWith(
        expect.objectContaining({ payload: expect.objectContaining({ source: balanceSource }) }),
      );
      expect(deadline).toHaveBeenCalledWith(25000);
      expect(JSON.parse(stdout.mock.calls[0]![0])).toMatchObject({
        id: 'total-and-balance',
        outcome: 'NEEDS_RESOLUTION',
        projected: false,
        promptVersion: 'source-report-v4',
        contextRecovery:
          variant === 'recovered capture'
            ? { version: 'shared-bill-context-v1', candidateIndex: 1, obligationId: 'bill-a' }
            : null,
      });
    } finally {
      process.argv = prior;
    }
  },
);

test.each([false, true])(
  'a targeted run consumes one synthetic slot (cold start %s)',
  async (coldStart) => {
    const { mkdtempSync, readdirSync, rmSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const actual = await vi.importActual<typeof BedrockModule>('../src/application/bedrock.js');
    const { balanceReport } = await import('./extraction.corpus.js');
    const dir = mkdtempSync(join(tmpdir(), 'fg-targeted-test-'));
    const prior = process.argv;
    const deadline = vi.spyOn(AbortSignal, 'timeout');
    const count = vi.fn();
    const converse = vi.fn(async () => ({
      $metadata: {},
      metrics: { latencyMs: 1 },
      stopReason: 'end_turn' as const,
      output: {
        message: {
          role: 'assistant' as const,
          content: [{ text: balanceReport(!coldStart, true) }],
        },
      },
      usage: { inputTokens: 100, outputTokens: 60, totalTokens: 160 },
    }));
    try {
      for (let i = 0; i < 11; i++) actual.reserveAttempt(dir);
      const reserve = vi.fn(() => actual.beginAttempt(dir));
      vi.doMock('../src/application/bedrock.js', () => ({
        configuredProvider: () =>
          actual.bedrockProvider({ count, converse }, reserve, 'local-bytes'),
      }));
      vi.spyOn(console, 'log').mockImplementation(() => {});
      process.argv = [
        'node',
        'evaluate-bedrock',
        'evaluate',
        '--case',
        'total-and-balance',
        ...(coldStart ? ['--cold-start'] : []),
      ];
      await import('../scripts/evaluate-bedrock.js');
      expect(deadline).toHaveBeenCalledExactlyOnceWith(coldStart ? 120000 : 25000);
      expect(reserve).toHaveBeenCalledTimes(1);
      expect(converse).toHaveBeenCalledTimes(1);
      expect(readdirSync(dir)).toContain('attempt-12');
      vi.resetModules();
      await expect(import('../scripts/evaluate-bedrock.js')).rejects.toThrow(
        'Evaluation stopped at total-and-balance',
      );
      expect(converse).toHaveBeenCalledTimes(1);
      expect(count).not.toHaveBeenCalled();
      expect(readdirSync(dir)).toHaveLength(12);
    } finally {
      process.argv = prior;
      rmSync(dir, { recursive: true });
    }
  },
);

test('the owner-targeted supplier follow-up dispatches once and preserves conservative review', async () => {
  const { supplierFollowUp } = await import('../scripts/evaluation-cases.js');
  const { liveKitchenRaw } = await import('./extraction.corpus.js');
  const infer = vi.fn(async () => ({
    raw: liveKitchenRaw,
    model: null,
    inputTokens: 110,
    outputTokens: 50,
  }));
  vi.doMock('../src/application/bedrock.js', () => ({
    configuredProvider: () => ({ origin: 'BEDROCK', infer }),
  }));
  const prior = process.argv;
  const output = vi.spyOn(console, 'log').mockImplementation(() => {});
  try {
    process.argv = ['node', 'evaluate-bedrock', 'evaluate', '--case', 'supplier-follow-up'];
    await import('../scripts/evaluate-bedrock.js');
    expect(infer).toHaveBeenCalledTimes(1);
    expect(infer).toHaveBeenCalledWith(
      expect.objectContaining({
        payload: expect.objectContaining({ source: supplierFollowUp.source }),
      }),
    );
    expect(JSON.parse(output.mock.calls[0]![0])).toMatchObject({
      id: 'supplier-follow-up',
      outcome: 'NEEDS_RESOLUTION',
      projected: false,
      contextRecovery: null,
      spansValid: true,
    });
  } finally {
    process.argv = prior;
  }
});
