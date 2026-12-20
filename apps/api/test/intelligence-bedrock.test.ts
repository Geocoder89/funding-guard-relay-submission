import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import type { ConverseCommand, ConverseCommandOutput } from '@aws-sdk/client-bedrock-runtime';
import {
  configuredIntelligenceProvider,
  bedrockIntelligenceProvider,
  intelligenceRequestBytes,
  intelligenceGenerationTokens,
  instruction,
} from '../src/application/intelligence-bedrock.js';
import type { IntelligenceTransportEvent } from '../src/application/intelligence-bedrock.js';
import {
  intelligenceAllowance,
  reserveIntelligenceAttempt,
  intelligenceLedgerDirectory,
} from '../src/application/intelligence-ledger.js';
import { createIntelligenceRuntime } from '../src/application/intelligence.js';
import { ledgerDirectory, profile, sdkOptions } from '../src/application/bedrock.js';
import { deferred, intelligenceCaseIds, syntheticIntelligenceCase } from './intelligence.corpus.js';
const dirs: string[] = [];
function ledger() {
  const dir = mkdtempSync(join(tmpdir(), 'intelligence-offline-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function response(command: ConverseCommand): ConverseCommandOutput {
  const payload = JSON.parse(command.input.messages![0]!.content![0]!.text!);
  const id = payload.claims.find((c: { kind: string }) => c.kind === 'OBJECTIVE').id;
  return {
    $metadata: {},
    metrics: { latencyMs: 9 },
    stopReason: 'end_turn',
    output: {
      message: {
        role: 'assistant',
        content: [
          {
            text: JSON.stringify({
              version: 'decision-intelligence-v1',
              focus: 'PROPOSAL',
              claimIds: [id],
            }),
          },
        ],
      },
    },
    usage: { inputTokens: 2500, outputTokens: 75, totalTokens: 2575 },
  };
}
function setup(
  transform: (reply: ConverseCommandOutput) => ConverseCommandOutput = (r) => r,
  directory = ledger(),
) {
  const send = vi.fn(async (command: ConverseCommand, signal: AbortSignal) => {
    signal.throwIfAborted();
    return transform(response(command));
  });
  const observe = vi.fn<(event: IntelligenceTransportEvent) => void>();
  const provider = bedrockIntelligenceProvider(send, directory, observe);
  const runtime = createIntelligenceRuntime();
  const d = syntheticIntelligenceCase('revised-kitchen');
  const run = (read = async () => d) =>
    runtime('business-demo', d.id, { expectedSnapshotVersion: d.snapshotVersion }, read, provider);
  return { directory, send, observe, provider, runtime, run };
}
test('separate opt-in rejects CI, tests, missing approval and simultaneous extraction', () => {
  expect(configuredIntelligenceProvider({})).toBeUndefined();
  expect(configuredIntelligenceProvider({ FINANCIAL_INTELLIGENCE_MODE: 'mock' })?.origin).toBe(
    'MOCK',
  );
  const live = {
    FINANCIAL_INTELLIGENCE_MODE: 'bedrock',
    INTELLIGENCE_EVALUATION_APPROVAL: 'synthetic-ordering-local-bytes-v1',
  };
  expect(configuredIntelligenceProvider(live)?.origin).toBe('BEDROCK');
  for (const extra of [
    { INTELLIGENCE_EVALUATION_APPROVAL: undefined },
    { NODE_ENV: 'test' },
    { CI: 'true' },
    { EVIDENCE_EXTRACTION_MODE: 'bedrock' },
  ])
    expect(() => configuredIntelligenceProvider({ ...live, ...extra })).toThrow(
      'Invalid intelligence configuration',
    );
  expect(intelligenceLedgerDirectory).not.toBe(ledgerDirectory);
  expect(sdkOptions).toMatchObject({
    region: 'us-east-1',
    maxAttempts: 1,
    ignoreConfiguredEndpointUrls: true,
  });
});
test.each(intelligenceCaseIds)(
  'complete command and claims fit bounds and ground %s',
  async (id) => {
    const t = setup();
    const d = syntheticIntelligenceCase(id);
    const run = () =>
      t.runtime(
        'business-demo',
        d.id,
        { expectedSnapshotVersion: d.snapshotVersion },
        async () => d,
        t.provider,
      );
    const result = await run();
    expect(result.origin).toBe('BEDROCK');
    expect(result.sections.some((c) => c.kind === 'OBJECTIVE')).toBe(true);
    expect(await run()).toEqual(result);
    expect(t.send).toHaveBeenCalledTimes(1);
    const command = t.send.mock.calls[0]![0];
    expect(readdirSync(t.directory)).toEqual(['attempt-1']);
    const bytes = Buffer.byteLength(JSON.stringify(command.input));
    expect(bytes).toBeLessThanOrEqual(intelligenceRequestBytes);
    expect(command.input).toMatchObject({
      modelId: profile,
      system: [{ text: instruction }],
      inferenceConfig: { maxTokens: intelligenceGenerationTokens },
      outputConfig: { textFormat: { type: 'json_schema' } },
    });
    const schema = JSON.parse(
      command.input.outputConfig?.textFormat?.structure?.jsonSchema?.schema ?? '',
    );
    expect(schema.required).toEqual(['version', 'focus', 'claimIds']);
    expect(schema.additionalProperties).toBe(false);
    expect(t.observe).toHaveBeenCalledWith(
      expect.objectContaining({
        requestBytes: bytes,
        inputTokens: 2500,
        outputTokens: 75,
        outcome: 'COMPLETE',
      }),
    );
  },
);
test.each([
  'refusal',
  'malformed-json',
  'extra-block',
  'user-role',
  'oversized',
  'unsupported',
  'missing-usage',
  'bad-usage',
  'zero-output-with-text',
  'input-overrun',
  'output-overrun',
] as const)('%s falls back; only uncertain or out-of-budget usage suspends', async (kind) => {
  const t = setup((reply) => {
    const message = reply.output!.message!;
    if (kind === 'refusal') Object.assign(reply, { stopReason: 'refusal' });
    if (kind === 'malformed-json') message.content = [{ text: '{' }];
    if (kind === 'extra-block') message.content!.push({ text: 'extra' });
    if (kind === 'user-role') message.role = 'user';
    if (kind === 'oversized') message.content = [{ text: 'x'.repeat(4097) }];
    if (kind === 'unsupported')
      message.content = [
        {
          text: '{"version":"decision-intelligence-v1","focus":"PROPOSAL","claimIds":["unknown"]}',
        },
      ];
    if (kind === 'missing-usage') Object.assign(reply, { usage: undefined });
    if (kind === 'bad-usage') reply.usage!.totalTokens = 0;
    if (kind === 'zero-output-with-text')
      reply.usage = { inputTokens: 2500, outputTokens: 0, totalTokens: 2500 };
    if (kind === 'input-overrun')
      reply.usage = { inputTokens: 8193, outputTokens: 75, totalTokens: 8268 };
    if (kind === 'output-overrun')
      reply.usage = { inputTokens: 2500, outputTokens: 1025, totalTokens: 3525 };
    return reply;
  });
  const result = await t.run();
  expect(result).toMatchObject({ origin: 'DETERMINISTIC', fallbackReason: 'INVALID_OUTPUT' });
  expect(result.mandatoryWarnings.length).toBeGreaterThan(0);
  const suspended = [
    'missing-usage',
    'bad-usage',
    'zero-output-with-text',
    'input-overrun',
    'output-overrun',
  ].includes(kind);
  expect(readdirSync(t.directory).sort()).toEqual(
    suspended ? ['attempt-1', 'suspended'] : ['attempt-1'],
  );
  expect((await t.run()).origin).toBe('DETERMINISTIC');
  expect(t.send).toHaveBeenCalledTimes(suspended ? 1 : 2);
});
test('full envelope limit rejects before reservation even when provider package fits', async () => {
  const t = setup();
  const d = syntheticIntelligenceCase('revised-kitchen');
  let order!: Parameters<typeof t.provider.order>[0];
  await t.runtime(
    'business-demo',
    d.id,
    { expectedSnapshotVersion: d.snapshotVersion },
    async () => d,
    {
      ...t.provider,
      identity: 'capture',
      async order(input) {
        order = input;
        return '{}';
      },
    },
  );
  const base = Buffer.byteLength(JSON.stringify(order));
  order.facts.engineVersion = 'x'.repeat(12 * 1024 - base + order.facts.engineVersion.length - 1);
  expect(Buffer.byteLength(JSON.stringify(order))).toBeLessThanOrEqual(12 * 1024);
  await expect(t.provider.order(order, new AbortController().signal)).rejects.toMatchObject({
    reason: 'INPUT_LIMIT',
  });
  expect(t.send).not.toHaveBeenCalled();
  expect(readdirSync(t.directory)).toEqual([]);
});
test('ledger fails closed when missing, invalid, locked, exhausted or suspended', async () => {
  const invalid = ledger();
  mkdirSync(join(invalid, 'attempt-2'), { mode: 0o700 });
  const full = ledger();
  for (let i = 0; i < intelligenceAllowance; i++) reserveIntelligenceAttempt(full)(false);
  const busy = ledger();
  const release = reserveIntelligenceAttempt(busy);
  expect(() => reserveIntelligenceAttempt(busy)).toThrow();
  release(true);
  for (const dir of [join(invalid, 'missing'), invalid, full, busy]) {
    const t = setup(undefined, dir);
    expect(await t.run()).toMatchObject({
      origin: 'DETERMINISTIC',
      fallbackReason: 'PROVIDER_UNAVAILABLE',
    });
    expect(t.send).not.toHaveBeenCalled();
  }
  expect(readdirSync(full)).toHaveLength(30);
});
test('separate process cannot reserve until the owner of the marker releases it', () => {
  const dir = ledger();
  const hold = reserveIntelligenceAttempt(dir);
  const attempt = () =>
    execFileSync(
      process.execPath,
      [
        '--import',
        'tsx',
        '--input-type=module',
        '-e',
        "import { reserveIntelligenceAttempt } from './src/application/intelligence-ledger.ts'; try {reserveIntelligenceAttempt(process.argv[1])(false); console.log('reserved')} catch {console.log('denied')}",
        dir,
      ],
      { cwd: new URL('..', import.meta.url), encoding: 'utf8' },
    ).trim();
  expect(attempt()).toBe('denied');
  hold(false);
  expect(attempt()).toBe('reserved');
  expect(readdirSync(dir).sort()).toEqual(['attempt-1', 'attempt-2']);
});
test.each(['throttled', 'transport'])(
  'uncertain %s rejection consumes and suspends securely',
  async (name) => {
    const t = setup();
    t.send.mockRejectedValueOnce(
      Object.assign(new Error('sensitive'), {
        name: name === 'throttled' ? 'ThrottlingException' : 'Error',
      }),
    );
    expect(await t.run()).toMatchObject({
      origin: 'DETERMINISTIC',
      fallbackReason: 'PROVIDER_UNAVAILABLE',
    });
    expect(readdirSync(t.directory).sort()).toEqual(['attempt-1', 'suspended']);
    expect(JSON.stringify(t.observe.mock.calls)).not.toContain('sensitive');
  },
);
test('runtime cancellation suspends before late transport completion and cannot cache it', async () => {
  const dir = ledger();
  const held = deferred<ConverseCommandOutput>();
  const send = vi.fn(async () => held.promise);
  const provider = bedrockIntelligenceProvider(send, dir);
  const runtime = createIntelligenceRuntime(Date.now, 10);
  const d = syntheticIntelligenceCase('initial');
  const run = () =>
    runtime('demo', d.id, { expectedSnapshotVersion: d.snapshotVersion }, async () => d, provider);
  expect(await run()).toMatchObject({ fallbackReason: 'PROVIDER_TIMEOUT' });
  expect(readdirSync(dir).sort()).toEqual(['attempt-1', 'suspended']);
  expect(await run()).toMatchObject({ fallbackReason: 'PROVIDER_BUSY' });
  held.resolve({ $metadata: {} } as ConverseCommandOutput);
  await vi.waitFor(async () =>
    expect(await run()).toMatchObject({ fallbackReason: 'PROVIDER_UNAVAILABLE' }),
  );
  expect(send).toHaveBeenCalledTimes(1);
});
test('stale completion is rejected and never promoted into the successful Bedrock cache', async () => {
  const t = setup();
  const d = syntheticIntelligenceCase('revised-kitchen');
  const read = vi.fn().mockResolvedValueOnce(d).mockRejectedValue(new Error('STALE_SNAPSHOT'));
  await expect(t.run(read)).rejects.toThrow('STALE_SNAPSHOT');
  expect((await t.run()).origin).toBe('BEDROCK');
  expect(t.send).toHaveBeenCalledTimes(2);
});

test('an already-aborted request does not consume or suspend an allowance', async () => {
  const t = setup();
  const d = syntheticIntelligenceCase('initial');
  const cancelled = AbortSignal.abort();
  await t.runtime(
    'business-demo',
    d.id,
    { expectedSnapshotVersion: d.snapshotVersion },
    async () => d,
    {
      ...t.provider,
      identity: 'pre-aborted',
      order: (input) => t.provider.order(input, cancelled),
    },
  );
  expect(t.send).not.toHaveBeenCalled();
  expect(readdirSync(t.directory)).toEqual([]);
  expect(t.observe).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'ABORTED' }));
});
