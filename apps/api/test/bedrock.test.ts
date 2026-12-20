import { test, expect, vi } from 'vitest';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ConverseCommandOutput } from '@aws-sdk/client-bedrock-runtime';
import {
  bedrockProvider,
  configuredProvider,
  reserveAttempt,
  profile,
  sdkOptions,
  grammar,
  localRequestByteLimit,
  beginAttempt,
} from '../src/application/bedrock.js';
import type { Transport } from '../src/application/bedrock.js';
import {
  extract,
  excerptInstruction,
  inspectOutput,
  resolveExcerpts,
} from '../src/application/extraction-provider.js';
import { bills, request, excerptOutput, output, candidate, source } from './extraction.corpus.js';
const raw = excerptOutput(candidate());
export function envelope(): ConverseCommandOutput {
  return {
    $metadata: {},
    stopReason: 'end_turn',
    output: { message: { role: 'assistant', content: [{ text: raw }] } },
    usage: { inputTokens: 80, outputTokens: 100, totalTokens: 180 },
    metrics: { latencyMs: 17 },
  };
}
function setup(reply = envelope()) {
  const count = vi.fn<Transport['count']>().mockResolvedValue(80),
    converse = vi.fn<Transport['converse']>().mockResolvedValue(reply),
    reserve = vi.fn();
  const provider = bedrockProvider({ count, converse }, reserve);
  const signal = new AbortController().signal;
  return { count, converse, reserve, signal, run: () => extract(provider, request, bills, signal) };
}
test('Converse isolates instructions, pins transport/schema and propagates abort', async () => {
  const t = setup();
  expect((await t.run()).provenance.metadata).toMatchObject({
    configuredProfile: profile,
    model: null,
    outcome: 'EXTRACTED',
    inputTokens: 80,
    outputTokens: 100,
  });
  const [command, signal] = t.converse.mock.calls[0]!;
  expect(signal).toBe(t.signal);
  expect(t.count.mock.calls[0]![1]).toBe(signal);
  expect(command.input).toEqual({
    modelId: profile,
    system: [{ text: excerptInstruction }],
    messages: [
      {
        role: 'user',
        content: [
          {
            text: JSON.stringify({
              source,
              obligations: bills.map(({ id, projectId }) => ({ id, projectId })),
            }),
          },
        ],
      },
    ],
    inferenceConfig: { maxTokens: 2048 },
    outputConfig: {
      textFormat: {
        type: 'json_schema',
        structure: { jsonSchema: { name: 'evidence_excerpts_v2', schema: grammar } },
      },
    },
  });
  expect(Object.keys(JSON.parse(grammar).properties.candidates.items.properties).sort()).toEqual(
    Object.keys(JSON.parse(raw).candidates[0]).sort(),
  );
  expect(sdkOptions).toMatchObject({ region: 'us-east-1', maxAttempts: 1 });
  expect(t.reserve).toHaveBeenCalledTimes(1);
});
test.each(['max_tokens', 'refusal', 'tool_use', 'guardrail_intervened'] as const)(
  'rejects parseable %s output',
  async (stopReason) => {
    const t = setup({
      ...envelope(),
      stopReason: stopReason as ConverseCommandOutput['stopReason'],
    });
    const r = await t.run();
    expect(r.observation.amountCents).toBeNull();
    expect(r.provenance.rawOutput).toBe(raw);
  },
);
test.each([undefined, -1, 2049])('preflight rejects %s before reservation', async (n) => {
  const t = setup();
  t.count.mockResolvedValue(n);
  expect((await t.run()).provenance.metadata.outcome).toBe('UNAVAILABLE');
  expect(t.converse).not.toHaveBeenCalled();
  expect(t.reserve).not.toHaveBeenCalled();
});
test.each(['AccessDeniedException', 'ThrottlingException', 'ModelNotReadyException'])(
  'bounded failure for %s',
  async (name) => {
    const t = setup();
    t.converse.mockRejectedValue(Object.assign(new Error('unrestricted AWS detail'), { name }));
    const r = await t.run();
    expect(r.provenance.metadata.outcome).toBe(
      name === 'ThrottlingException' ? 'THROTTLED' : 'UNAVAILABLE',
    );
    expect(JSON.stringify(r)).not.toContain('unrestricted');
    expect(t.reserve).toHaveBeenCalledTimes(1);
  },
);
test('missing usage, oversized text and extra blocks never project', async () => {
  for (const variant of ['usage', 'oversize', 'blocks', 'empty']) {
    const r = envelope();
    if (variant === 'usage') r.usage = undefined;
    else
      r.output = {
        message: {
          role: 'assistant',
          content:
            variant === 'empty'
              ? []
              : variant === 'blocks'
                ? [{ text: raw }, { text: 'more' }]
                : [{ text: 'x'.repeat(16385) }],
        },
      };
    expect((await setup(r).run()).observation.amountCents).toBeNull();
  }
});
test('private ledger persists twelve atomic reservations across consumers', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pfg-ledger-'));
  try {
    for (let i = 0; i < 12; i++) reserveAttempt(dir);
    expect(() => reserveAttempt(dir)).toThrow('exhausted');
  } finally {
    rmSync(dir, { recursive: true });
  }
});
test('configuration fails closed before client construction', () => {
  expect(configuredProvider({})).toBeUndefined();
  expect(configuredProvider({ EVIDENCE_EXTRACTION_MODE: 'mock' })?.origin).toBe('MOCK');
  for (const mode of ['typo', 'bedrock'])
    expect(() => configuredProvider({ EVIDENCE_EXTRACTION_MODE: mode })).toThrow();
});
test('projection cites the later full supporting statement and retains both spans', () => {
  const c = candidate();
  c.spans.unshift({ start: 0, end: 7, text: 'Kitchen' });
  const r = inspectOutput(output(c), source, bills);
  expect(r.observation.excerpt).toBe(source);
  expect(r.validated?.candidates[0]?.spans).toEqual(c.spans);
});

test('local bytes requires its own explicit approval for the shared CLI and API provider', () => {
  const local = {
    EVIDENCE_EXTRACTION_MODE: 'bedrock',
    BEDROCK_PREFLIGHT_METHOD: 'local-bytes',
    BEDROCK_EVALUATION_APPROVAL: 'synthetic-us-profile-with-local-byte-limit',
  };
  expect(configuredProvider(local)?.origin).toBe('BEDROCK');
  for (const extra of [
    { BEDROCK_PREFLIGHT_METHOD: undefined },
    { BEDROCK_PREFLIGHT_METHOD: 'other' },
    { BEDROCK_EVALUATION_APPROVAL: undefined },
    { BEDROCK_EVALUATION_APPROVAL: 'synthetic-us-profile-with-estimated-schema-overhead' },
    { CI: 'true' },
    { NODE_ENV: 'test' },
  ])
    expect(() => configuredProvider({ ...local, ...extra })).toThrow();
  expect(configuredProvider({ ...local, EVIDENCE_EXTRACTION_MODE: undefined })).toBeUndefined();
});

test('all runner cases fit with complete command provenance and no Mantle calls', async () => {
  const corpus = await import('../scripts/evaluation-cases.js');
  const t = setup();
  const provider = bedrockProvider(t, t.reserve, 'local-bytes');
  const sizes: number[] = [];
  for (const c of corpus.cases) {
    const r = await extract(
      provider,
      { ...request, originalText: c.source },
      corpus.bills,
      t.signal,
    );
    const bytes = Buffer.byteLength(JSON.stringify(t.converse.mock.lastCall![0].input));
    sizes.push(bytes);
    expect(bytes).toBeLessThanOrEqual(localRequestByteLimit);
    expect(r.provenance.metadata.transport).toMatchObject({
      requestBytes: bytes,
      preflightMethod: 'local-bytes',
      preflightTokens: null,
    });
  }
  expect(t.count).not.toHaveBeenCalled();
  expect(t.reserve).toHaveBeenCalledTimes(corpus.cases.length);
  expect(sizes).toEqual([2832, 2858, 2821, 2820, 2823, 2895, 2873, 2874]);
});

test('local limit counts UTF-8 and escaping and rejects one excess byte before reservation', async () => {
  const t = setup();
  const provider = bedrockProvider(t, t.reserve, 'local-bytes');
  const prefix = '💵"\n';
  const run = (source: string) =>
    extract(provider, { ...request, originalText: source }, bills, t.signal);
  await run(prefix);
  const size = Buffer.byteLength(JSON.stringify(t.converse.mock.lastCall![0].input));
  const boundary = prefix + 'x'.repeat(localRequestByteLimit - size);
  await run(boundary);
  const rejected = await run(boundary + 'x');
  expect(rejected.provenance.metadata).toMatchObject({
    findings: ['REQUEST_BYTE_LIMIT'],
    transport: { requestBytes: localRequestByteLimit + 1, preflightTokens: null },
  });
  expect(t.reserve).toHaveBeenCalledTimes(2);
  expect(t.converse).toHaveBeenCalledTimes(2);
  expect(t.count).not.toHaveBeenCalled();
});

test.each(['overrun', 'missing usage', 'lost reply'])(
  'local %s consumes one slot and suspends further attempts',
  async (failure) => {
    const dir = mkdtempSync(join(tmpdir(), 'pfg-local-'));
    try {
      const t = setup();
      const reply = envelope();
      if (failure === 'overrun') reply.usage!.inputTokens = 4097;
      else reply.usage = undefined;
      if (failure === 'lost reply') t.converse.mockRejectedValue(new Error('no reply'));
      else t.converse.mockResolvedValue(reply);
      const run = () =>
        extract(
          bedrockProvider(t, () => beginAttempt(dir), 'local-bytes'),
          request,
          bills,
          t.signal,
        );
      expect((await run()).observation.amountCents).toBeNull();
      expect((await run()).provenance.metadata.outcome).toBe('UNAVAILABLE');
      expect(readdirSync(dir).sort()).toEqual(['attempt-1', 'suspended']);
      expect(t.count).not.toHaveBeenCalled();
      expect(t.converse).toHaveBeenCalledTimes(1);
    } finally {
      rmSync(dir, { recursive: true });
    }
  },
);

test('unique excerpts retain untouched raw JSON separately from normalized UTF-16 spans', async () => {
  const result = await setup().run();
  expect(result.provenance.rawOutput).toBe(raw);
  expect(result.provenance.metadata).toMatchObject({
    schemaVersion: 'observation-excerpts-v2',
    promptVersion: 'source-report-v4',
    validated: { schemaVersion: 'observation-v1', candidates: [candidate()] },
  });
  const original = '💵e\u0301\r\n' + source;
  const checked = inspectOutput(raw, original, bills, true);
  expect(checked.outcome).toBe('NEEDS_RESOLUTION');
  expect(checked.validated?.candidates[0]?.spans).toEqual([
    { start: 6, end: original.length, text: source },
  ]);
});
test.each([
  ['fabricated', 'missing'],
  ['altered', source.replace('USD', 'usd')],
])('rejects %s excerpts including alongside a fully grounded candidate', (_label, text) => {
  const r = inspectOutput(excerptOutput(candidate(), candidate(text)), source, bills, true);
  expect(r).toMatchObject({
    outcome: 'INVALID_OUTPUT',
    validated: null,
    findings: ['INVALID_SOURCE_SPAN'],
    observation: { amountCents: null },
  });
});
test.each([
  [source + source, source],
  ['aaaa', 'aaa'],
])('abstains on repeated or overlapping locations', (original, excerpt) => {
  const r = inspectOutput(excerptOutput(candidate(excerpt)), original, bills, true);
  expect(r).toMatchObject({
    outcome: 'NEEDS_RESOLUTION',
    validated: null,
    findings: ['AMBIGUOUS_SOURCE_SPAN'],
    observation: { amountCents: null },
  });
});
test('keeps duplicate and competing candidates and rejects an unsupported extra candidate', () => {
  const second = source.replace('bill-a', 'bill-b').replace('Kitchen', 'Bathroom');
  for (const other of [
    candidate(),
    candidate(second, { candidateObligationId: 'bill-b', candidateProjectId: 'project-b' }),
  ]) {
    const r = inspectOutput(excerptOutput(candidate(), other), source + ' ' + second, bills, true);
    expect(r.outcome).toBe('NEEDS_RESOLUTION');
    expect(r.validated?.candidates).toHaveLength(2);
    expect(r.observation.amountCents).toBeNull();
  }
  const r = inspectOutput(
    excerptOutput(candidate(), candidate(source, { amountCents: 1 })),
    source,
    bills,
    true,
  );
  expect(r).toMatchObject({
    outcome: 'INVALID_OUTPUT',
    validated: null,
    findings: ['UNSUPPORTED_AMOUNT'],
  });
});
test('historical Bedrock provenance with provider offsets remains readable', async () => {
  const { extractionProvenanceSchema } = await import('@funding-guard/contracts');
  const { provenance } = await setup().run();
  const historical = {
    ...provenance,
    rawOutput: output(candidate()),
    metadata: {
      ...provenance.metadata,
      schemaVersion: 'observation-v1',
      promptVersion: 'source-report-v1',
    },
  };
  const v2 = {
    ...provenance,
    metadata: { ...provenance.metadata, promptVersion: 'source-report-v2' },
  };
  expect(extractionProvenanceSchema.parse(v2)).toEqual(v2);
  const v3 = { ...v2, metadata: { ...v2.metadata, promptVersion: 'source-report-v3' } };
  expect(extractionProvenanceSchema.parse(v3)).toEqual(v3);
  expect(extractionProvenanceSchema.parse(historical)).toEqual(historical);
  expect(inspectOutput(historical.rawOutput, source, bills, true).outcome).toBe('INVALID_OUTPUT');
});

test.each([
  ['mismatched currency', 'USD 10,000.00', 'EUR', 1000000, source],
  ['missing currency', 'USD 10,000.00', null, 1000000, source],
  ['fabricated prefix', 'EUR 10,000.00', 'EUR', 1000000, source],
  [
    'noncontiguous expression',
    'USD 10,000.00',
    'USD',
    1000000,
    source.replace('USD ', 'USD amount '),
  ],
  ['incorrect cents', 'USD 10,000.00', 'USD', 10000, source],
  ['malformed grouping', 'USD 10,00.00', 'USD', 100000, source.replace('10,000', '10,00')],
  ['excess precision', 'USD 10,000.000', 'USD', 1000000, source.replace('.00', '.000')],
  ['signed amount', 'USD -10,000.00', 'USD', 1000000, source.replace('USD ', 'USD -')],
  ['partial decimal', 'USD 10,000.0', 'USD', 1000000, source],
  ['partial currency', 'USD 10,000.00', 'USD', 1000000, source.replace('USD', 'XUSD')],
] as const)(
  'rejects %s without repairing the provider amount',
  (_name, text, currency, amountCents, original) => {
    const raw = excerptOutput(
      candidate(original, { reportedAmountText: text, currency, amountCents }),
    );
    const result = inspectOutput(raw, original, bills, true);
    expect(result.outcome).toBe('INVALID_OUTPUT');
    expect(result.findings).toContain('UNSUPPORTED_AMOUNT');
    expect(result.validated).toBeNull();
  },
);

test('separate verified excerpts cannot establish a complete prefixed expression', () => {
  const c = candidate(source, {
    reportedAmountText: 'USD 10,000.00',
    spans: ['USD', '10,000.00'].map((text) => ({ start: 0, end: text.length, text })),
  });
  expect(inspectOutput(excerptOutput(c), source, bills, true).findings).toContain(
    'UNSUPPORTED_AMOUNT',
  );
});
test('normalizing supported amounts preserves competing observations and v1 strictness', () => {
  const first = candidate(source, { reportedAmountText: 'USD 10,000.00' });
  const second = source.replace('10,000', '12,000');
  const competing = candidate(second, {
    reportedAmountText: 'USD 12,000.00',
    amountCents: 1200000,
  });
  const result = inspectOutput(excerptOutput(first, competing), source + ' ' + second, bills, true);
  expect(result.outcome).toBe('NEEDS_RESOLUTION');
  expect(result.observation.amountCents).toBeNull();
  expect(result.validated?.candidates.map((c) => c.reportedAmountText)).toEqual([
    '10,000.00',
    '12,000.00',
  ]);
  expect(inspectOutput(output(first), source, bills).findings).toContain('UNSUPPORTED_AMOUNT');
});

test.each([
  [false, true],
  [false, false],
  [true, true],
  [true, false],
])(
  'candidate-level bill evidence (shared context %s, catalogue ambiguity %s)',
  async (shared, ambiguity) => {
    const { balanceReport, balanceSource } = await import('./extraction.corpus.js');
    const raw = balanceReport(shared, ambiguity);
    const result = inspectOutput(raw, balanceSource, bills, true);
    expect(result.observation.amountCents).toBeNull();
    if (shared) {
      expect(result.outcome).toBe('NEEDS_RESOLUTION');
      expect(result.findings).toEqual(['HUMAN_RESOLUTION_REQUIRED']);
      expect(result.validated?.candidates.map((c) => c.amountCents)).toEqual([1000000, 800000]);
      expect(result.validated?.ambiguities).toEqual(JSON.parse(raw).ambiguities);
    } else {
      expect(result).toMatchObject({
        outcome: 'INVALID_OUTPUT',
        findings: ['UNSUPPORTED_BILL'],
        validated: null,
      });
    }
  },
);
test('candidate cannot borrow another obligation from a different statement for automatic projection', () => {
  const other = source.replace('Kitchen bill-a', 'Bathroom bill-b').replace('10,000', '8,000');
  const original = source + ' ' + other;
  const wrong = candidate(other, { reportedAmountText: '8,000.00', amountCents: 800000 });
  expect(inspectOutput(excerptOutput(wrong), original, bills, true).findings).toContain(
    'UNSUPPORTED_BILL',
  );
  wrong.spans.push(candidate().spans[0]!);
  wrong.ambiguities.push('Conflicting bill context.');
  const result = inspectOutput(excerptOutput(wrong), original, bills, true);
  expect(result.observation.amountCents).toBeNull();
  expect(result.validated?.candidates[0]?.ambiguities).toEqual(wrong.ambiguities);
});

test('exact attempt-five excerpts both resolve uniquely at the captured UTF-16 offsets', async () => {
  const { capturedBalanceRaw, balanceSource } = await import('./extraction.corpus.js');
  expect(resolveExcerpts(capturedBalanceRaw, balanceSource).diagnostics).toEqual([
    { candidateIndex: 0, excerptIndex: 0, status: 'unique', start: 0, end: 42 },
    { candidateIndex: 1, excerptIndex: 0, status: 'unique', start: 44, end: 89 },
  ]);
});
