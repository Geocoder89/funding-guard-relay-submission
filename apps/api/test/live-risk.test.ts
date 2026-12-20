import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { expect, test } from 'vitest';
import { kitchenSource } from '../src/application/extraction-provider.js';
import { profile } from '../src/application/bedrock.js';
import { runtimeConfig, liveTransport, runtimeDispatcher } from '../src/inference/live.js';
import {
  exactCommand,
  model,
  mockCostBound,
  validProof,
  envelope,
} from '../src/inference/policy.js';
import { riskApproval, riskProof } from '../src/inference/risk.js';

const payload = {
  operation: 'EXTRACTION',
  payload: { source: kitchenSource, obligations: [{ id: 'bill-a', projectId: 'project-a' }] },
} as const;
const input = envelope.parse(payload);
const now = new Date('2026-12-12T14:00:00Z');
const approvalInput = {
  version: 'mvp-estimated-risk-v1',
  ownerAcceptedEstimate: true,
  deploymentId: randomUUID(),
  accountId: '000000000000',
  region: 'us-east-1',
  profile,
  model,
  configVersion: 'standard-converse-v1',
  reviewedAt: '2026-12-12T12:00:00Z',
  startsAt: '2026-12-12T13:00:00Z',
  expiresAt: '2026-12-13T13:00:00Z',
  contextPlanningTokens: 200000,
  inputMicroUsdPerMillion: 1100000,
  outputMicroUsdPerMillion: 5500000,
  reservationMicroUsd: 240000,
  dispatchCeiling: 40,
  monetaryCeilingMicroUsd: 9600000,
  initialDispatchCeiling: 4,
};

test('fixed approved risk is separate from synthetic certification and expires', () => {
  const live = exactCommand(input, 'BEDROCK')!;
  const mock = exactCommand(input)!;
  const approval = riskApproval(approvalInput);
  expect(live.maxOutput).toBe(2048);
  expect(Buffer.byteLength(live.bytes)).toBeLessThanOrEqual(3072);
  expect(riskProof(approval, live, now)).toMatchObject({
    maximumCost: 231264n,
    maxInput: 4096,
    approvalDigest: approval.digest,
  });
  expect(riskProof(approval, mock, now)).toBeNull();
  expect(validProof(mockCostBound(mock, now), live, now)).toBe(false);
  expect(riskProof(approval, live, new Date(approvalInput.expiresAt))).toBeNull();
  expect(() => riskApproval({ ...approvalInput, ownerAcceptedEstimate: false })).toThrow();
  for (const incompatible of [
    { region: 'us-west-2' },
    { profile: 'arbitrary' },
    { model: 'another' },
    { configVersion: 'unknown' },
  ])
    expect(riskProof(approval, { ...live, ...incompatible }, now)).toBeNull();
  expect(envelope.safeParse({ operation: 'STREAM', payload: {} }).success).toBe(false);
  expect(envelope.safeParse({ ...payload, model: 'foreign', endpoint: 'elsewhere' }).success).toBe(
    false,
  );
});

test('FRIEND approval is explicit, named, and limited to eight calls across three grants', () => {
  const grants = [3, 3, 2].map((calls) => ({
    id: randomUUID(),
    grantGeneration: 1,
    workspaceGeneration: 1,
    calls,
  }));
  const window = { kind: 'FRIEND', acceptanceOf: randomUUID(), grants };
  const proposed = { ...approvalInput, continuationOf: randomUUID(), window };
  expect(riskApproval(proposed).data.window).toEqual(window);
  for (const invalid of [
    { ...window, grants: [] },
    { ...window, grants: [...grants, { ...grants[0]!, id: randomUUID(), calls: 1 }] },
    { ...window, grants: [{ ...grants[0]!, calls: 9 }] },
    { ...window, grants: [grants[0], grants[0]] },
    { ...window, grants: [{ ...grants[0]!, grantGeneration: 0 }] },
    { ...window, acceptanceOf: undefined },
    { ...window, allowAllFriends: true },
  ])
    expect(() => riskApproval({ ...proposed, window: invalid })).toThrow();
  expect(() => riskApproval({ ...proposed, continuationOf: undefined })).toThrow();
  expect(() => riskApproval({ ...proposed, dispatchCeiling: 48 })).toThrow();
  // Existing owner and Relay envelopes are unchanged.
  expect(
    riskApproval({
      ...proposed,
      window: { ...window, kind: 'RELAY', grants: [{ ...grants[0]!, calls: 12 }] },
    }).data.window?.kind,
  ).toBe('RELAY');
  expect(() =>
    riskApproval({
      ...proposed,
      window: { kind: 'OWNER', grants: [{ ...grants[0]!, calls: 4 }] },
    }),
  ).toThrow();
});

test('EXTERNAL approval binds separate named groups, grant count, budgets and seven-day duration', () => {
  const named = (accessGroup: 'FRIEND' | 'RELAY', calls: number) => ({
    id: randomUUID(),
    grantGeneration: 1,
    workspaceGeneration: 1,
    accessGroup,
    calls,
  });
  const friends = [named('FRIEND', 3), named('FRIEND', 3), named('FRIEND', 2)];
  const relays = [named('RELAY', 4), named('RELAY', 3), named('RELAY', 3), named('RELAY', 2)];
  const grants = [...friends, ...relays];
  const window = { kind: 'EXTERNAL', acceptanceOf: randomUUID(), grants };
  const proposed = { ...approvalInput, continuationOf: randomUUID(), window };
  expect(riskApproval(proposed).data.window).toEqual(window);
  expect(
    riskApproval({
      ...proposed,
      expiresAt: '2026-12-19T13:00:00Z',
    }).data.window?.kind,
  ).toBe('EXTERNAL');
  for (const invalid of [
    { ...window, grants: friends },
    { ...window, grants: relays },
    {
      ...window,
      grants: [...friends.slice(0, 2), named('FRIEND', 1), named('FRIEND', 1), relays[0]!],
    },
    {
      ...window,
      grants: [friends[0]!, ...relays.slice(0, 3), named('RELAY', 1), named('RELAY', 1)],
    },
    { ...window, grants: [named('FRIEND', 9), relays[0]!] },
    { ...window, grants: [friends[0]!, named('RELAY', 12), named('RELAY', 1)] },
    { ...window, grants: [friends[0]!, { ...relays[0]!, id: friends[0]!.id }] },
    { ...window, grants: [friends[0]!, { ...relays[0]!, accessGroup: 'OWNER' }] },
    { ...window, grants: [friends[0]!, { ...relays[0]!, accessGroup: undefined }] },
    { ...window, acceptanceOf: undefined },
    { ...window, grantAll: true },
  ])
    expect(() => riskApproval({ ...proposed, window: invalid })).toThrow();
  expect(() => riskApproval({ ...proposed, expiresAt: '2026-12-19T13:00:01Z' })).toThrow();
  expect(() => riskApproval({ ...proposed, continuationOf: undefined })).toThrow();
  expect(() => riskApproval({ ...proposed, window: { ...window, kind: 'FRIEND' } })).toThrow();
});

const credentials = async () => ({
  accessKeyId: 'ASIA0000000000000000',
  secretAccessKey: 'synthetic-not-a-key',
  sessionToken: 'synthetic-session',
  expiration: new Date(Date.now() + 900000),
});

test('the real SDK stack preserves an unexpected numeric usage dimension and sends a fixed default-tier command', async () => {
  const command = exactCommand(input, 'BEDROCK')!;
  let requests = 0;
  const dispatch = runtimeDispatcher(credentials, {
    async handle(req: { hostname: string; path: string; body: unknown }) {
      requests++;
      expect(req.hostname).toBe('bedrock-runtime.us-east-1.amazonaws.com');
      expect(req.path).toContain('/converse');
      const body = JSON.parse(String(req.body));
      expect(body.serviceTier).toEqual({ type: 'default' });
      for (const forbidden of [
        'toolConfig',
        'additionalModelRequestFields',
        'guardrailConfig',
        'performanceConfig',
      ])
        expect(body).not.toHaveProperty(forbidden);
      return {
        response: {
          statusCode: 200,
          headers: { 'x-amzn-requestid': 'wire-fixture' },
          body: Readable.from([
            JSON.stringify({
              output: { message: { role: 'assistant', content: [{ text: '{}' }] } },
              stopReason: 'end_turn',
              serviceTier: { type: 'default' },
              metrics: { latencyMs: 2 },
              usage: {
                inputTokens: 250000,
                outputTokens: 100,
                totalTokens: 250100,
                unexpectedBillableUnits: 9000,
              },
            }),
          ]),
        },
      };
    },
  });
  const result = await liveTransport(dispatch).execute(
    input,
    command,
    new AbortController().signal,
  );
  expect(requests).toBe(1);
  expect(result.reply).toBeNull();
  expect(result.observation.evidence).toMatchObject({
    requestId: 'wire-fixture',
    inputTokens: 250000,
    standardInputOutputEstimateMicroUsd: '275550',
    unexpectedDimensions: [{ dimension: 'unexpectedBillableUnits', value: 9000 }],
  });
});

test('the SDK sends at most one attempt for a retryable transport rejection', async () => {
  let requests = 0;
  const dispatch = runtimeDispatcher(credentials, {
    async handle() {
      requests++;
      return {
        response: {
          statusCode: 503,
          headers: { 'x-amzn-requestid': 'only-attempt' },
          body: Readable.from(['{}']),
        },
      };
    },
  });
  expect(runtimeConfig.maxAttempts).toBe(1);
  const result = await liveTransport(dispatch).execute(
    input,
    exactCommand(input, 'BEDROCK')!,
    new AbortController().signal,
  );
  expect(requests).toBe(1);
  expect(result).toMatchObject({
    reply: null,
    observation: { bounded: null, evidence: { requestId: 'only-attempt' } },
  });
});

test('the real SDK signs each dispatch with the atomically replaced session and refuses expiry', async () => {
  const { temporaryBrokerCredentials } = await import('../src/inference/live.js');
  const { hostedLiveDeadlines } = await import('@funding-guard/contracts');
  const { mkdtemp, rename, writeFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const root = await mkdtemp(join(tmpdir(), 'fg-session-'));
  const file = join(root, 'session.json');
  const replace = async (key: string, remaining: number) => {
    await writeFile(
      file + '.new',
      JSON.stringify({
        AccessKeyId: key,
        SecretAccessKey: 'synthetic',
        SessionToken: 'test',
        Expiration: new Date(now.getTime() + remaining),
      }),
      { mode: 0o600 },
    );
    await rename(file + '.new', file);
  };
  const signatures: string[] = [];
  const dispatch = runtimeDispatcher(() => temporaryBrokerCredentials(file, () => now.getTime()), {
    async handle(req: { headers: Record<string, string> }) {
      signatures.push(req.headers['authorization'] ?? '');
      return { response: { statusCode: 503, headers: {}, body: Readable.from(['{}']) } };
    },
  });
  const infer = () =>
    liveTransport(dispatch).execute(
      input,
      exactCommand(input, 'BEDROCK')!,
      new AbortController().signal,
    );
  try {
    expect(Object.values(hostedLiveDeadlines)).toEqual([125000, 135000, 150000, 165000, 175000]);
    expect(runtimeConfig.requestHandler.requestTimeout).toBe(hostedLiveDeadlines.sdk);
    await replace('ASIA0000000000000001', 800_000);
    await infer();
    await replace('ASIA0000000000000002', 800_000);
    await infer();
    await replace('ASIA0000000000000003', 150_000);
    await expect(temporaryBrokerCredentials(file, () => now.getTime())).rejects.toThrow();
    await expect(infer()).resolves.toMatchObject({ reply: null });
    expect(signatures).toHaveLength(2);
    expect(signatures[0]).toContain('Credential=ASIA0000000000000001/');
    expect(signatures[1]).toContain('Credential=ASIA0000000000000002/');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
