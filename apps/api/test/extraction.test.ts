import { expect, test, vi } from 'vitest';
import { extractionRequestSchema } from '@funding-guard/contracts';
import {
  extract,
  fixtureProvider,
  inspectOutput,
  systemInstruction,
} from '../src/application/extraction-provider.js';
import { bills, candidate, corpus, mock, output, request, source } from './extraction.corpus.js';

test.each(corpus)('labelled offline evaluation: $name', async (item) => {
  const provider = mock(item.raw);
  const spy = vi.spyOn(provider, 'infer');
  const result = await extract(
    provider,
    { ...request, originalText: item.text },
    bills,
    new AbortController().signal,
  );
  expect(spy).toHaveBeenCalledTimes(1);
  const input = spy.mock.calls[0]![0];
  expect(input.payload).toEqual({
    source: item.text,
    obligations: bills.map(({ id, projectId }) => ({ id, projectId })),
  });
  expect(input.system).toBe(systemInstruction);
  expect(input.maxOutputTokens).toBe(2048);
  const { metadata, rawOutput } = result.provenance;
  expect(metadata.outcome).toBe(item.outcome);
  expect(rawOutput).toBe(typeof item.raw === 'string' ? item.raw : null);
  for (const c of metadata.validated?.candidates ?? [])
    for (const span of c.spans) expect(item.text.slice(span.start, span.end)).toBe(span.text);
  if (item.meaning) {
    expect(result.observation).toMatchObject({
      candidateObligationId: 'bill-a',
      comparedRevisionId: 'bill-a-revision-1',
      amountCents: 1000000,
      amountMeaning: item.meaning,
      currency: 'USD',
      dueDate: '2026-12-01',
      excerpt: item.text,
    });
    expect(metadata.validated?.candidates[0]).toMatchObject({
      candidateProjectId: 'project-a',
      reportedAmountText: '10,000.00',
    });
  } else
    expect(result.observation).toMatchObject({
      candidateObligationId: null,
      comparedRevisionId: null,
      amountCents: null,
      amountMeaning: 'UNKNOWN',
      currency: null,
      dueDate: null,
      excerpt: null,
    });
});

test.each([
  ['unsupported identifier', output(candidate(source, { candidateObligationId: 'ghost' }))],
  ['unrelated project', output(candidate(source, { candidateProjectId: 'project-b' }))],
  ['dollar sign implies USD', output(candidate(source.replace('USD', '$')))],
  ['non-calendar date', output(candidate(source, { dueDate: '2026-02-30' }))],
  ['rounding', output(candidate(source, { amountCents: 1000001 }))],
  ['four candidates', output(candidate(), candidate(), candidate(), candidate())],
  [
    'invoice total mislabeled outstanding',
    output(candidate(source.replace('outstanding balance', 'invoice total'))),
  ],
])('rejects %s', (_name, raw) => {
  const text = JSON.parse(raw).candidates[0].spans[0].text;
  expect(inspectOutput(raw, text, bills).outcome).toBe('INVALID_OUTPUT');
});
test.each([
  ['0', 0],
  ['0.01', 1],
  ['123.4', 12340],
  ['90,071,992,547,409.91', Number.MAX_SAFE_INTEGER],
] as const)('exact supported decimal %s', (text, cents) => {
  const s = source.replace('10,000.00', text);
  expect(
    inspectOutput(output(candidate(s, { reportedAmountText: text, amountCents: cents })), s, bills)
      .observation.amountCents,
  ).toBe(cents);
});
test('bounded UTF-8 input, output and candidate context', async () => {
  expect(
    extractionRequestSchema.safeParse({ ...request, originalText: 'é'.repeat(4000) }).success,
  ).toBe(true);
  expect(
    extractionRequestSchema.safeParse({ ...request, originalText: 'é'.repeat(4001) }).success,
  ).toBe(false);
  const infer = vi.fn(fixtureProvider.infer);
  const signal = new AbortController().signal;
  const overflow = await extract(
    { origin: 'MOCK', infer },
    request,
    Array(21).fill(bills[0]),
    signal,
  );
  expect(overflow.provenance.metadata.outcome).toBe('CONTEXT_LIMIT');
  expect(infer).not.toHaveBeenCalled();
  const oversized = await extract(mock('x'.repeat(16385)), request, bills, signal);
  expect(oversized.provenance).toMatchObject({
    rawOutput: null,
    metadata: { outcome: 'OUTPUT_LIMIT' },
  });
});

test('a transport token overrun preserves measured usage and bounded raw output without projecting fields', async () => {
  const raw = output(candidate());
  const result = await extract(
    {
      origin: 'MOCK',
      infer: async () => ({ raw, model: 'synthetic-eval', inputTokens: 90, outputTokens: 2049 }),
    },
    request,
    bills,
    new AbortController().signal,
  );
  expect(result.provenance).toMatchObject({
    rawOutput: raw,
    metadata: {
      outcome: 'OUTPUT_LIMIT',
      validated: null,
      inputTokens: 90,
      outputTokens: 2049,
      model: 'synthetic-eval',
    },
  });
  expect(result.observation.amountCents).toBeNull();
});
