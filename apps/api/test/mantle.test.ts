import { expect, test, vi } from 'vitest';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mantleCounter } from '../src/application/mantle.js';
import { bedrockProvider, beginAttempt, profile } from '../src/application/bedrock.js';
import type { Transport } from '../src/application/bedrock.js';
import { extract, systemInstruction } from '../src/application/extraction-provider.js';
import { evaluationUsage, evaluationDeadline } from '../scripts/evaluation-report.js';
import { request, bills, output, candidate } from './extraction.corpus.js';
const credentials = async () => ({
  accessKeyId: 'synthetic-key',
  secretAccessKey: 'synthetic-secret',
  sessionToken: 'synthetic-session',
});
const signal = new AbortController().signal;
const prompt = {
  system: systemInstruction,
  user: JSON.stringify({
    source: request.originalText,
    obligations: bills.map(({ id, projectId }) => ({ id, projectId })),
  }),
};
test('signs one exact Mantle request with temporary credentials', async () => {
  const send = vi.fn<typeof fetch>().mockResolvedValue(new Response('{"input_tokens":2048}'));
  expect(await mantleCounter(credentials, send)(prompt, signal)).toBe(2048);
  expect(send).toHaveBeenCalledTimes(1);
  const [url, init] = send.mock.calls[0]!;
  expect(url).toBe('https://bedrock-mantle.us-east-1.api.aws/anthropic/v1/messages/count_tokens');
  expect(init?.method).toBe('POST');
  expect(init?.redirect).toBe('error');
  expect(init?.signal).toBe(signal);
  expect(JSON.parse(String(init?.body))).toEqual({
    model: 'anthropic.claude-haiku-4-5',
    system: prompt.system,
    messages: [{ role: 'user', content: prompt.user }],
  });
  const headers = new Headers(init?.headers);
  expect(headers.get('authorization')).toMatch(
    /AWS4-HMAC-SHA256 Credential=synthetic-key\/\d{8}\/us-east-1\/bedrock-mantle\/aws4_request/,
  );
  expect(headers.get('x-amz-security-token')).toBe('synthetic-session');
  expect(headers.get('anthropic-version')).toBe('2023-06-01');
});
test.each([
  'authorization',
  'network',
  'missing',
  'invalid',
  'excess',
  'oversize',
  'declared-size',
  'abort',
])('Mantle %s blocks all inference', async (kind) => {
  const controller = new AbortController();
  const send = vi.fn<typeof fetch>(async () => {
    if (kind === 'network') throw new Error('private error');
    if (kind === 'authorization') return new Response('private error', { status: 403 });
    if (kind === 'declared-size')
      return new Response('{"input_tokens":1}', { headers: { 'content-length': '5000' } });
    return new Response(
      kind === 'oversize'
        ? ' '.repeat(4096) + '{"input_tokens":1}'
        : kind === 'excess'
          ? '{"input_tokens":2049}'
          : kind === 'missing'
            ? '{}'
            : '{"input_tokens":"12"}',
    );
  });
  if (kind === 'abort') controller.abort();
  const converse = vi.fn<Transport['converse']>(),
    reserve = vi.fn();
  const r = await extract(
    bedrockProvider({ count: mantleCounter(credentials, send), converse }, reserve),
    request,
    bills,
    controller.signal,
  );
  expect(r.provenance.metadata.outcome).toBe(kind === 'abort' ? 'TIMEOUT' : 'UNAVAILABLE');
  expect(send).toHaveBeenCalledTimes(kind === 'abort' ? 0 : 1);
  expect(converse).not.toHaveBeenCalled();
  expect(reserve).not.toHaveBeenCalled();
});
test('overrun persists usage and suspends a recreated application or runner', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fg-budget-'));
  try {
    const converse = vi.fn<Transport['converse']>().mockResolvedValue({
      $metadata: {},
      stopReason: 'end_turn',
      output: { message: { role: 'assistant', content: [{ text: output(candidate()) }] } },
      usage: { inputTokens: 4097, outputTokens: 12, totalTokens: 4109 },
      metrics: { latencyMs: 10 },
    });
    const run = () =>
      extract(
        bedrockProvider({ count: async () => 100, converse }, () => beginAttempt(dir)),
        request,
        bills,
        signal,
      );
    const r = await run();
    expect(r.provenance).toMatchObject({
      rawOutput: output(candidate()),
      metadata: {
        outcome: 'UNAVAILABLE',
        findings: ['REPORTED_INPUT_OVER_BUDGET'],
        inputTokens: 4097,
        outputTokens: 12,
      },
    });
    expect(evaluationUsage(r.provenance.metadata)).toMatchObject({
      configuredProfile: profile,
      preflightTokens: 100,
      inputTokens: 4097,
      outputTokens: 12,
      stopReason: 'end_turn',
      serviceLatencyMs: 10,
      estimatedUsd: (4097 * 1.1 + 12 * 5.5) / 1e6,
    });
    expect((await run()).provenance.metadata.outcome).toBe('UNAVAILABLE');
    expect(converse).toHaveBeenCalledTimes(1);
    expect(readdirSync(dir).sort()).toEqual(['attempt-1', 'suspended']);
  } finally {
    rmSync(dir, { recursive: true });
  }
});
test('initialization alone uses the cold deadline and unknown measurements remain null', async () => {
  expect(evaluationDeadline('initialize')).toBe(120000);
  expect(evaluationDeadline('evaluate')).toBe(25000);
  const r = await extract(
    bedrockProvider({ count: async () => undefined, converse: vi.fn() }, vi.fn()),
    request,
    bills,
    signal,
  );
  expect(evaluationUsage(r.provenance.metadata)).toMatchObject({
    configuredProfile: profile,
    preflightTokens: null,
    serviceLatencyMs: null,
    inputTokens: null,
    outputTokens: null,
    estimatedUsd: null,
    stopReason: null,
  });
});
