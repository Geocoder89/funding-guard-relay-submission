import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { BedrockRuntimeClient, ConverseCommand } from '@aws-sdk/client-bedrock-runtime';
import type { ConverseCommandInput, ConverseCommandOutput } from '@aws-sdk/client-bedrock-runtime';
import type { DeserializeMiddleware } from '@smithy/types';
import { extractionOutputBytes, hostedLiveDeadlines } from '@funding-guard/contracts';
import { exactCommand, region, cost, sha } from './policy.js';
import type { CommandIdentity, Payload } from './policy.js';
import type { UsageObservation } from './ledger.js';

export const runtimeConfig = {
  region,
  endpoint: 'https://bedrock-runtime.us-east-1.amazonaws.com',
  maxAttempts: 1,
  retryMode: 'standard',
  requestHandler: {
    connectionTimeout: 3000,
    requestTimeout: hostedLiveDeadlines.sdk,
    throwOnRequestTimeout: true,
  },
} as const;
const responseBytes = 98_304;
const wireStopReasons = new Set([
  'end_turn',
  'max_tokens',
  'refusal',
  'guardrail_intervened',
  'content_filtered',
  'tool_use',
  'stop_sequence',
  'model_context_window_exceeded',
]);
const metered = new Set([
  'inputTokens',
  'outputTokens',
  'totalTokens',
  'cacheReadInputTokens',
  'cacheWriteInputTokens',
  'cacheDetails',
]);
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
const count = (value: unknown) =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
const observedNumber = (value: unknown) =>
  typeof value === 'number' ? (Number.isFinite(value) ? value : String(value)) : null;
const requestId = (value: unknown) =>
  typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value) ? value : null;
const errorStatus = (value: unknown) => {
  const name = record(value)['name'];
  return name === 'ThrottlingException'
    ? 'THROTTLED'
    : name === 'AccessDeniedException'
      ? 'ACCESS_DENIED'
      : 'TRANSPORT_UNAVAILABLE';
};

type Capture = (body: unknown) => void;
export type RuntimeDispatch = (
  command: ConverseCommand,
  signal: AbortSignal,
  capture: Capture,
) => Promise<ConverseCommandOutput>;

export function runtimeDispatcher(
  credentials: () => Promise<{
    accessKeyId: string;
    secretAccessKey: string;
    sessionToken: string;
    expiration: Date;
  }>,
  requestHandler?: NonNullable<
    ConstructorParameters<typeof BedrockRuntimeClient>[0]
  >['requestHandler'],
): RuntimeDispatch {
  return async (command, signal, capture) => {
    const identity = await credentials();
    signal.throwIfAborted();
    const client = new BedrockRuntimeClient({
      ...runtimeConfig,
      credentials: identity,
      ...(requestHandler ? { requestHandler } : {}),
    });
    // Observe the bounded JSON wire envelope before the SDK deserializer can discard
    // unfamiliar billing fields. Capture only usage/tier in the caller; the body
    // stays in memory long enough for the existing output validators.
    command.middlewareStack.addRelativeTo(
      ((next) => async (args) => {
        const result = await next(args);
        const http = result.response as { body?: unknown };
        if (!(http.body instanceof Readable)) return result;
        const parts: Buffer[] = [];
        let total = 0;
        for await (const piece of http.body) {
          signal.throwIfAborted();
          const part = Buffer.isBuffer(piece) ? piece : Buffer.from(piece as Uint8Array);
          total += part.length;
          if (total > responseBytes) {
            http.body.destroy();
            throw new Error('Bounded response exceeded');
          }
          parts.push(part);
        }
        const body = Buffer.concat(parts);
        try {
          capture(JSON.parse(body.toString('utf8')));
        } catch {
          // The deserializer below owns response-shape errors.
        }
        http.body = Readable.from([body]);
        return result;
      }) as DeserializeMiddleware<ConverseCommandInput, ConverseCommandOutput>,
      {
        name: 'captureGovernedConverseUsage',
        relation: 'after',
        toMiddleware: 'deserializerMiddleware',
      },
    );
    try {
      return await client.send(command, { abortSignal: signal });
    } finally {
      if (!requestHandler) client.destroy();
    }
  };
}

export async function temporaryBrokerCredentials(path: string, now = Date.now) {
  const fd = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const info = await fd.stat();
    if (
      !info.isFile() ||
      (info.mode & 0o777) !== 0o600 ||
      info.uid !== process.getuid?.() ||
      info.size > 8192
    )
      throw new Error('Protected broker session credentials required');
    const data = record(JSON.parse(await fd.readFile('utf8')));
    const accessKeyId = data['AccessKeyId'];
    const secretAccessKey = data['SecretAccessKey'];
    const sessionToken = data['SessionToken'];
    const expiration = new Date(String(data['Expiration']));
    if (
      typeof accessKeyId !== 'string' ||
      !/^ASIA[A-Z0-9]{16}$/.test(accessKeyId) ||
      typeof secretAccessKey !== 'string' ||
      !secretAccessKey ||
      typeof sessionToken !== 'string' ||
      !sessionToken ||
      !(expiration.getTime() > now() + hostedLiveDeadlines.broker + 15_000)
    )
      throw new Error('Current temporary broker session required');
    return { accessKeyId, secretAccessKey, sessionToken, expiration };
  } finally {
    await fd.close();
  }
}

function usageEvidence(
  wire: unknown,
  response: ConverseCommandOutput | undefined,
  completion: string,
  exceptionMetadata: unknown,
) {
  const outer = record(wire);
  const usage = record(outer['usage'] ?? response?.usage);
  const input = count(usage['inputTokens']);
  const output = count(usage['outputTokens']);
  const total = count(usage['totalTokens']);
  const service = record(outer['serviceTier'] ?? response?.serviceTier)['type'];
  const tier =
    typeof service === 'string' && ['default', 'flex', 'priority', 'reserved'].includes(service)
      ? service
      : service === undefined
        ? 'missing'
        : 'unexpected';
  const read = usage['cacheReadInputTokens'];
  const write = usage['cacheWriteInputTokens'];
  const details = usage['cacheDetails'];
  const wireExtensions = Object.entries(usage).filter(([key]) => !metered.has(key));
  const extras = wireExtensions.filter(([key, value]) => {
    if (key === 'cacheReadInputTokenCount') return !(value === 0 && read === 0);
    if (key === 'cacheWriteInputTokenCount') return !(value === 0 && write === 0);
    if (key === 'serverToolUsage')
      return !(
        value !== null &&
        typeof value === 'object' &&
        !Array.isArray(value) &&
        Object.getPrototypeOf(value) === Object.prototype &&
        Object.keys(value).length === 0
      );
    return true;
  });
  const unknown = extras.map(([key, value]) => ({
    dimension: /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(key) ? key : 'unrecognized',
    value: observedNumber(value),
    type: value === null ? 'null' : typeof value,
  }));
  const stop = outer['stopReason'] ?? response?.stopReason;
  const stopReason =
    typeof stop === 'string' && wireStopReasons.has(stop)
      ? stop
      : stop === undefined
        ? null
        : 'unknown';
  const estimated = input !== null && output !== null ? cost(input, output).toString() : null;
  return {
    evidence: {
      completion,
      requestId: requestId(response?.$metadata.requestId ?? record(exceptionMetadata)['requestId']),
      stopReason,
      tier,
      inputTokens: observedNumber(usage['inputTokens']),
      outputTokens: observedNumber(usage['outputTokens']),
      totalTokens: observedNumber(usage['totalTokens']),
      cacheReadInputTokens: observedNumber(read),
      cacheWriteInputTokens: observedNumber(write),
      cacheDetails: Array.isArray(details)
        ? details
            .filter((entry) => entry && typeof entry === 'object' && !Array.isArray(entry))
            .map((item: unknown) => {
              const entry = record(item);
              return {
                ttl: ['5m', '1h'].includes(String(entry['ttl'])) ? String(entry['ttl']) : 'unknown',
                inputTokens: observedNumber(entry['inputTokens']),
              };
            })
        : [],
      cacheDetailCount: Array.isArray(details) ? details.length : null,
      cacheDetailType: details === undefined ? null : typeof details,
      unexpectedDimensions: unknown,
      unexpectedDimensionCount: extras.length,
      ...(wireExtensions.length > 0 || (Array.isArray(details) && details.length > 0)
        ? { usageDigest: sha(JSON.stringify(usage)) }
        : {}),
      standardInputOutputEstimateMicroUsd: estimated,
    },
    bounded:
      completion === 'RESPONSE' &&
      input !== null &&
      output !== null &&
      total !== null &&
      BigInt(input) + BigInt(output) === BigInt(total) &&
      tier === 'default' &&
      (read === undefined || read === 0) &&
      (write === undefined || write === 0) &&
      (details === undefined || (Array.isArray(details) && details.length === 0)) &&
      extras.length === 0
        ? { input, output }
        : null,
    stopReason,
  };
}

export interface LiveResult {
  observation: UsageObservation;
  reply: {
    raw: string | null;
    input: number;
    output: number;
    stopReason: string | null;
    requestBytes: number;
    latencyMs: number | null;
    failure?: 'INVALID_OUTPUT' | 'OUTPUT_LIMIT';
  } | null;
}

export function liveTransport(send: RuntimeDispatch) {
  return {
    kind: 'live' as const,
    async execute(
      input: Payload,
      command: CommandIdentity,
      signal: AbortSignal,
    ): Promise<LiveResult> {
      const expected = exactCommand(input, 'BEDROCK');
      if (
        !expected ||
        expected.origin !== command.origin ||
        expected.bytes !== command.bytes ||
        expected.digest !== command.digest
      )
        throw new Error('Mismatched fixed Converse command');
      let wire: unknown;
      let response: ConverseCommandOutput | undefined;
      let exceptionMetadata: unknown;
      let completion = 'RESPONSE';
      try {
        signal.throwIfAborted();
        response = await send(
          new ConverseCommand(JSON.parse(expected.bytes) as ConverseCommandInput),
          signal,
          (body) => {
            const responseEnvelope = record(body);
            wire = {
              usage: responseEnvelope['usage'],
              serviceTier: responseEnvelope['serviceTier'],
              stopReason: responseEnvelope['stopReason'],
            };
          },
        );
        if (signal.aborted) completion = 'TIMEOUT';
      } catch (error) {
        exceptionMetadata = record(error)['$metadata'];
        completion =
          signal.aborted || record(error)['name'] === 'TimeoutError'
            ? 'TIMEOUT'
            : errorStatus(error);
      }
      if ((response?.$metadata.attempts ?? 1) !== 1) completion = 'UNEXPECTED_TRANSPORT_ATTEMPTS';
      const evidence = usageEvidence(wire, response, completion, exceptionMetadata);
      if (!evidence.bounded || !response) return { observation: evidence, reply: null };
      const message = response.output?.message;
      const block = message?.content?.length === 1 ? message.content[0] : undefined;
      const raw =
        typeof block?.text === 'string' && Object.keys(block).length === 1 ? block.text : null;
      const oversized =
        raw !== null &&
        Buffer.byteLength(raw) > (input.operation === 'EXTRACTION' ? extractionOutputBytes : 4096);
      const failure =
        oversized || response.stopReason === 'max_tokens'
          ? 'OUTPUT_LIMIT'
          : response.stopReason !== 'end_turn' || message?.role !== 'assistant' || raw === null
            ? 'INVALID_OUTPUT'
            : undefined;
      return {
        observation: evidence,
        reply: {
          raw: oversized ? null : raw,
          input: evidence.bounded.input,
          output: evidence.bounded.output,
          stopReason: evidence.stopReason,
          requestBytes: Buffer.byteLength(expected.bytes),
          latencyMs: count(response.metrics?.latencyMs),
          ...(failure ? { failure } : {}),
        },
      };
    },
  };
}
export type LiveTransport = ReturnType<typeof liveTransport>;
