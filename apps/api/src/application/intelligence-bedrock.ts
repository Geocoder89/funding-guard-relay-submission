import { BedrockRuntimeClient, ConverseCommand } from '@aws-sdk/client-bedrock-runtime';
import type { ConverseCommandOutput } from '@aws-sdk/client-bedrock-runtime';
import { performance } from 'node:perf_hooks';
import { intelligenceVersion, intelligenceOutputSchema } from '@funding-guard/contracts';
import { profile, sdkOptions } from './bedrock.js';
import { intelligenceLedgerDirectory, reserveIntelligenceAttempt } from './intelligence-ledger.js';
import { IntelligenceProviderError, mockIntelligenceProvider } from './intelligence.js';
import type { IntelligenceProvider } from './intelligence.js';

export const intelligenceRequestBytes = 12 * 1024;
export const intelligenceInputTokens = 8192;
export const intelligenceGenerationTokens = 1024;
const providerVersion = 'bedrock-claim-order-v1';
export const instruction = `Prioritize the supplied supported claims for a synthetic funding review.
Choose PROPOSAL for the immediate funding objective and downstream consequences, or COMPARISON for the stored alternative's coverage, trade-offs and residual risks. Include the required objective or comparison claim for that focus. Prioritize material risks, uncertainty and recorded prerequisites.
Return only decision-intelligence-v1 JSON. List between one and twelve unique supplied claim IDs from the chosen focus or DECISION scope. Preserve the supplied claim boundaries. Do not calculate money, invent facts or alternatives, write prose, recommend actions or change selection eligibility.`;
const grammar = JSON.stringify({
  type: 'object',
  additionalProperties: false,
  required: ['version', 'focus', 'claimIds'],
  properties: {
    version: { type: 'string', enum: [intelligenceVersion] },
    focus: { type: 'string', enum: intelligenceOutputSchema.shape.focus.options },
    claimIds: { type: 'array', items: { type: 'string' } },
  },
});
type Transport = (command: ConverseCommand, signal: AbortSignal) => Promise<ConverseCommandOutput>;
type Outcome =
  | 'COMPLETE'
  | 'INPUT_LIMIT'
  | 'LEDGER_UNAVAILABLE'
  | 'INVALID_USAGE'
  | 'USAGE_LIMIT'
  | 'INVALID_ENVELOPE'
  | 'OUTPUT_LIMIT'
  | 'TRANSPORT_FAILURE'
  | 'ABORTED';
export interface IntelligenceTransportEvent {
  requestBytes: number;
  inputTokens: number | null;
  outputTokens: number | null;
  latencyMs: number;
  serviceLatencyMs: number | null;
  outcome: Outcome;
  stopReason: string | null;
}
const boundedStops = [
  'end_turn',
  'max_tokens',
  'refusal',
  'guardrail_intervened',
  'content_filtered',
  'tool_use',
  'stop_sequence',
  'model_context_window_exceeded',
];
const integer = (n: unknown) =>
  typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : null;

// Pure envelope construction also lets offline evaluation measure the exact V1 command.
export function intelligenceConverseCommand(user: string) {
  return new ConverseCommand({
    modelId: profile,
    system: [{ text: instruction }],
    messages: [{ role: 'user', content: [{ text: user }] }],
    inferenceConfig: { maxTokens: intelligenceGenerationTokens },
    outputConfig: {
      textFormat: {
        type: 'json_schema',
        structure: { jsonSchema: { name: 'decision_intelligence_v1', schema: grammar } },
      },
    },
  });
}

export function bedrockIntelligenceProvider(
  send: Transport,
  directory: string,
  observe: (event: IntelligenceTransportEvent) => void = () => {},
): IntelligenceProvider {
  return {
    origin: 'BEDROCK',
    identity: `${providerVersion}:${profile}`,
    order: boundedIntelligenceTransport(
      send,
      () => reserveIntelligenceAttempt(directory),
      intelligenceConverseCommand,
      observe,
    ),
  };
}

export function boundedIntelligenceTransport<T>(
  send: Transport,
  reserve: () => (suspend: boolean) => void,
  commandFor: (user: string) => ConverseCommand,
  observe: (event: IntelligenceTransportEvent) => void = () => {},
) {
  return async (input: T, signal: AbortSignal): Promise<string> => {
    const started = performance.now();
    const user = JSON.stringify(input);
    const command = commandFor(user);
    const event: IntelligenceTransportEvent = {
      requestBytes: Buffer.byteLength(JSON.stringify(command.input), 'utf8'),
      inputTokens: null,
      outputTokens: null,
      stopReason: null,
      latencyMs: 0,
      serviceLatencyMs: null,
      outcome: 'ABORTED',
    };
    let finish: ((suspend: boolean) => void) | undefined;
    let suspend = true;
    let reported = false;
    const report = () => {
      if (reported) return;
      reported = true;
      event.latencyMs = Math.round(performance.now() - started);
      observe(event);
    };
    const reject = (
      outcome: Outcome,
      reason: ConstructorParameters<typeof IntelligenceProviderError>[0],
    ) => {
      event.outcome = outcome;
      throw new IntelligenceProviderError(reason);
    };
    const settle = (mark: boolean) => {
      const complete = finish;
      finish = undefined;
      complete?.(mark);
    };
    // If the transport ignores cancellation, persist suspension while it still holds the runtime slot.
    const abort = () => {
      event.outcome = 'ABORTED';
      try {
        settle(true);
      } catch {
        /* An unsuccessful rename retains the exclusive marker. */
      } finally {
        report();
      }
    };
    try {
      signal.throwIfAborted();
      if (
        Buffer.byteLength(user, 'utf8') > 12 * 1024 ||
        event.requestBytes > intelligenceRequestBytes
      )
        return reject('INPUT_LIMIT', 'INPUT_LIMIT');
      try {
        finish = reserve();
      } catch {
        return reject('LEDGER_UNAVAILABLE', 'PROVIDER_UNAVAILABLE');
      }
      signal.addEventListener('abort', abort, { once: true });
      let reply: ConverseCommandOutput;
      try {
        reply = await send(command, signal);
      } catch {
        return reject(signal.aborted ? 'ABORTED' : 'TRANSPORT_FAILURE', 'PROVIDER_UNAVAILABLE');
      }
      signal.throwIfAborted();
      event.serviceLatencyMs = integer(reply?.metrics?.latencyMs);
      event.stopReason = boundedStops.includes(reply?.stopReason ?? '') ? reply.stopReason! : null;
      event.inputTokens = integer(reply?.usage?.inputTokens);
      event.outputTokens = integer(reply?.usage?.outputTokens);
      const total = integer(reply?.usage?.totalTokens);
      const message = reply?.output?.message;
      const block = message?.content?.length === 1 ? message.content[0] : undefined;
      if (
        !event.inputTokens ||
        event.outputTokens === null ||
        total === null ||
        (event.outputTokens === 0 && typeof block?.text === 'string' && block.text.length > 0) ||
        total !== event.inputTokens + event.outputTokens ||
        (reply.usage?.cacheReadInputTokens ?? 0) !== 0 ||
        (reply.usage?.cacheWriteInputTokens ?? 0) !== 0
      )
        return reject('INVALID_USAGE', 'INVALID_OUTPUT');
      if (
        event.inputTokens > intelligenceInputTokens ||
        event.outputTokens > intelligenceGenerationTokens
      )
        return reject('USAGE_LIMIT', 'INVALID_OUTPUT');
      suspend = false;
      if (
        reply.stopReason !== 'end_turn' ||
        message?.role !== 'assistant' ||
        typeof block?.text !== 'string' ||
        Object.keys(block).length !== 1 ||
        !block.text.trim() ||
        !event.outputTokens
      )
        return reject('INVALID_ENVELOPE', 'INVALID_OUTPUT');
      if (Buffer.byteLength(block.text, 'utf8') > 4096)
        return reject('OUTPUT_LIMIT', 'INVALID_OUTPUT');
      event.outcome = 'COMPLETE';
      return block.text;
    } finally {
      signal.removeEventListener('abort', abort);
      try {
        settle(suspend);
      } finally {
        report();
      }
    }
  };
}

export function configuredIntelligenceProvider(
  env: NodeJS.ProcessEnv,
  observe?: (event: IntelligenceTransportEvent) => void,
) {
  const mode = env['FINANCIAL_INTELLIGENCE_MODE'];
  if (!mode || mode === 'disabled') return undefined;
  if (mode === 'mock') return mockIntelligenceProvider;
  if (
    mode !== 'bedrock' ||
    env['CI'] ||
    env['NODE_ENV'] === 'test' ||
    env['INTELLIGENCE_EVALUATION_APPROVAL'] !== 'synthetic-ordering-local-bytes-v1' ||
    env['EVIDENCE_EXTRACTION_MODE'] === 'bedrock'
  )
    throw new Error('Invalid intelligence configuration');
  const client = new BedrockRuntimeClient({
    ...sdkOptions,
    // The 25s application and 150s CLI abort signals remain authoritative.
    requestHandler: {
      socketTimeout: 160_000,
      requestTimeout: 160_000,
      throwOnRequestTimeout: true,
    },
  });
  return bedrockIntelligenceProvider(
    (command, signal) => client.send(command, { abortSignal: signal }),
    intelligenceLedgerDirectory,
    observe,
  );
}
