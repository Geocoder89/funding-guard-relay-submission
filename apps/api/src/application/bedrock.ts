import { BedrockRuntimeClient, ConverseCommand } from '@aws-sdk/client-bedrock-runtime';
import type { ConverseCommandOutput } from '@aws-sdk/client-bedrock-runtime';
import {
  mkdirSync,
  openSync,
  fsyncSync,
  closeSync,
  lstatSync,
  renameSync,
  rmdirSync,
  readdirSync,
} from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import {
  extractionOutputBytes,
  observationSchema,
  excerptSchemaVersion,
} from '@funding-guard/contracts';
import { fixtureProvider } from './extraction-provider.js';
import type { ExtractionProvider, InferenceInput } from './extraction-provider.js';

import { mantleCounter } from './mantle.js';
export const profile = 'us.anthropic.claude-haiku-4-5-20251001-v1:0';
export const sdkOptions = {
  region: 'us-east-1',
  maxAttempts: 1,
  ignoreConfiguredEndpointUrls: true,
} as const;
const str = { type: 'string' };
const nullable = (type: string) => ({ anyOf: [{ type }, { type: 'null' }] });
const array = (items: object) => ({ type: 'array', items });
const object = (properties: Record<string, object>) => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});
export const grammar = JSON.stringify(
  object({
    schemaVersion: { type: 'string', enum: [excerptSchemaVersion] },
    candidates: array(
      object({
        candidateObligationId: nullable('string'),
        candidateProjectId: nullable('string'),
        reportedAmountText: nullable('string'),
        amountCents: nullable('integer'),
        amountMeaning: { type: 'string', enum: observationSchema.shape.amountMeaning.options },
        currency: nullable('string'),
        dueDate: nullable('string'),
        excerpts: array(str),
        missingFields: array(str),
        ambiguities: array(str),
      }),
    ),
    ambiguities: array(str),
  }),
);

// Owner prepares this fixed private directory once for the evaluation session. Never recreate it on startup.
export const ledgerDirectory = join(homedir(), '.funding-guard-bedrock-evaluation');
export function reserveAttempt(directory: string) {
  const info = lstatSync(directory);
  if (!info.isDirectory() || (info.mode & 0o077) !== 0)
    throw new Error('Private evaluation ledger required');
  for (let i = 1; i <= 12; i++) {
    try {
      mkdirSync(join(directory, 'attempt-' + i), { mode: 0o700 });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'EEXIST') continue;
      throw new Error('Ledger unavailable', { cause: e });
    }
    const fd = openSync(directory, 'r');
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    return;
  }
  throw new Error('Evaluation allowance exhausted');
}
// The durable in-flight marker serializes API/CLI reservations. A crash or failed
// suspension write leaves it in place for owner investigation.
export function beginAttempt(directory: string) {
  const active = join(directory, 'in-flight');
  const info = lstatSync(directory);
  if (!info.isDirectory() || (info.mode & 0o077) !== 0)
    throw new Error('Private evaluation ledger required');
  mkdirSync(active, { mode: 0o700 });
  try {
    if (readdirSync(directory).includes('suspended'))
      throw new Error('Evaluation session suspended');
    reserveAttempt(directory);
  } catch (e) {
    rmdirSync(active);
    throw e;
  }
  return (suspend: boolean) => {
    try {
      if (suspend) renameSync(active, join(directory, 'suspended'));
      else rmdirSync(active);
      const fd = openSync(directory, 'r');
      try {
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
    } catch (error) {
      // A failed rename leaves the durable in-flight marker blocking all new reservations.
      // Preserve the already returned provider usage for the owner's investigation.
      if (!suspend) throw error;
    }
  };
}
export type PreflightMethod = 'local-bytes' | 'mantle';
export const localRequestByteLimit = 3072;
export interface Transport {
  count(prompt: { system: string; user: string }, signal: AbortSignal): Promise<number | undefined>;
  converse(command: ConverseCommand, signal: AbortSignal): Promise<ConverseCommandOutput>;
}
export function extractionConverseCommand(system: string, user: string) {
  return new ConverseCommand({
    modelId: profile,
    system: [{ text: system }],
    messages: [{ role: 'user', content: [{ text: user }] }],
    inferenceConfig: { maxTokens: 2048 },
    outputConfig: {
      textFormat: {
        type: 'json_schema',
        structure: { jsonSchema: { name: 'evidence_excerpts_v2', schema: grammar } },
      },
    },
  });
}
export function bedrockProvider(
  transport: Transport,
  reserve: () => (suspend: boolean) => void,
  preflightMethod: PreflightMethod = 'mantle',
): ExtractionProvider {
  return {
    origin: 'BEDROCK',
    configuredProfile: profile,
    async infer(input: InferenceInput) {
      const user = JSON.stringify(input.payload);
      const command = extractionConverseCommand(input.system, user);
      const measurement = {
        preflightMethod,
        requestBytes: Buffer.byteLength(JSON.stringify(command.input), 'utf8'),
        preflightTokens: null as number | null,
        stopReason: null,
        latencyMs: null,
      };
      const empty = {
        raw: null,
        model: null,
        inputTokens: null,
        outputTokens: null,
        transport: measurement,
      };
      let finish: ((suspend: boolean) => void) | undefined;
      let suspend = false;
      try {
        input.signal.throwIfAborted();
        if (preflightMethod === 'local-bytes') {
          if (measurement.requestBytes > localRequestByteLimit)
            return { ...empty, failure: { outcome: 'UNAVAILABLE', code: 'REQUEST_BYTE_LIMIT' } };
        } else {
          const tokens = await transport.count({ system: input.system, user }, input.signal);
          if (tokens !== undefined && Number.isSafeInteger(tokens) && tokens > 0)
            measurement.preflightTokens = tokens;
          if (measurement.preflightTokens === null || measurement.preflightTokens > 2048)
            return {
              ...empty,
              failure: { outcome: 'UNAVAILABLE', code: 'TOKEN_PREFLIGHT_REJECTED' },
            };
        }
        input.signal.throwIfAborted();
        finish = reserve();
        // A dispatched request can incur usage even if its reply is lost.
        suspend = true;
        const response = await transport.converse(command, input.signal);
        const blocks = response.output?.message?.content;
        const block = blocks?.length === 1 ? blocks[0] : undefined;
        const raw =
          typeof block?.text === 'string' && Object.keys(block).length === 1 ? block.text : null;
        const usage = (n: unknown) =>
          typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : null;
        const result = {
          raw,
          transport: {
            ...measurement,
            latencyMs: usage(response.metrics?.latencyMs),
            stopReason: [
              'end_turn',
              'max_tokens',
              'refusal',
              'guardrail_intervened',
              'content_filtered',
              'tool_use',
              'stop_sequence',
              'model_context_window_exceeded',
            ].includes(response.stopReason ?? '')
              ? response.stopReason!
              : 'unknown',
          },
          model: null,
          inputTokens: usage(response.usage?.inputTokens),
          outputTokens: usage(response.usage?.outputTokens),
        };
        const overrun = (result.inputTokens ?? 0) > 4096;
        suspend = overrun || result.inputTokens === null || result.outputTokens === null;
        if (overrun)
          return {
            ...result,
            raw: raw !== null && Buffer.byteLength(raw) <= extractionOutputBytes ? raw : null,
            failure: { outcome: 'UNAVAILABLE', code: 'REPORTED_INPUT_OVER_BUDGET' },
          };
        if (raw !== null && Buffer.byteLength(raw) > extractionOutputBytes)
          return { ...result, raw: null, failure: { outcome: 'OUTPUT_LIMIT', code: 'BYTE_LIMIT' } };
        if (response.stopReason === 'max_tokens' || (result.outputTokens ?? 0) > 2048)
          return { ...result, failure: { outcome: 'OUTPUT_LIMIT', code: 'TOKEN_LIMIT' } };
        if (
          response.stopReason !== 'end_turn' ||
          response.output?.message?.role !== 'assistant' ||
          raw === null
        )
          return {
            ...result,
            failure: { outcome: 'INVALID_OUTPUT', code: 'INCOMPLETE_OR_REFUSED' },
          };
        if (result.inputTokens === null || result.outputTokens === null)
          return { ...result, failure: { outcome: 'INVALID_OUTPUT', code: 'INVALID_USAGE' } };
        return result;
      } catch (error) {
        if (input.signal.aborted)
          return { ...empty, failure: { outcome: 'TIMEOUT', code: 'PROVIDER_TIMEOUT' } };
        if (error instanceof Error && error.name === 'ThrottlingException')
          return { ...empty, failure: { outcome: 'THROTTLED', code: 'PROVIDER_THROTTLED' } };
        return {
          ...empty,
          failure: {
            outcome: 'UNAVAILABLE',
            code:
              error instanceof Error && error.name === 'AccessDeniedException'
                ? 'ACCESS_DENIED'
                : 'TRANSPORT_OR_PREFLIGHT_UNAVAILABLE',
          },
        };
      } finally {
        finish?.(suspend);
      }
    },
  };
}
export function configuredProvider(env: NodeJS.ProcessEnv) {
  const mode = env['EVIDENCE_EXTRACTION_MODE'];
  if (!mode || mode === 'disabled') return undefined;
  if (mode === 'mock') return fixtureProvider;
  const method = env['BEDROCK_PREFLIGHT_METHOD'] ?? 'mantle';
  const approval =
    method === 'local-bytes'
      ? 'synthetic-us-profile-with-local-byte-limit'
      : 'synthetic-us-profile-with-estimated-schema-overhead';
  if (
    (method !== 'mantle' && method !== 'local-bytes') ||
    mode !== 'bedrock' ||
    env['CI'] ||
    env['NODE_ENV'] === 'test' ||
    env['BEDROCK_EVALUATION_APPROVAL'] !== approval
  )
    throw new Error('Invalid extraction configuration');
  const client = new BedrockRuntimeClient(sdkOptions);
  return bedrockProvider(
    {
      count: mantleCounter(client.config.credentials),
      converse: (c, signal) => client.send(c, { abortSignal: signal }),
    },
    () => beginAttempt(ledgerDirectory),
    method,
  );
}
