import { BedrockRuntimeClient, ConverseCommand } from '@aws-sdk/client-bedrock-runtime';
import { profile, sdkOptions } from './bedrock.js';
import {
  boundedIntelligenceTransport,
  intelligenceGenerationTokens,
} from './intelligence-bedrock.js';
import {
  narrativeGrammar,
  narrativeGrammarName,
  narrativeInstruction,
  narrativePromptVersion,
} from './narrative.js';
import type { NarrativeInput } from './narrative.js';
import { mockNarrativeProvider } from './narrative-runtime.js';
import type { NarrativeProvider } from './narrative-runtime.js';
import { narrativeLedgerDirectory, reserveNarrativeAttempt } from './intelligence-ledger.js';

export const narrativeApproval = 'synthetic-narrative-v2-six-dispatches';
export function requireExclusiveLiveProviders(env: NodeJS.ProcessEnv) {
  if (
    [
      env['EVIDENCE_EXTRACTION_MODE'],
      env['FINANCIAL_INTELLIGENCE_MODE'],
      env['FINANCIAL_INTELLIGENCE_V2_MODE'],
    ].filter((mode) => mode === 'bedrock').length > 1
  )
    throw new Error('Enable at most one live inference provider');
}
export function configuredNarrativeProvider(
  env: NodeJS.ProcessEnv,
  observe?: Parameters<typeof boundedIntelligenceTransport>[3],
) {
  requireExclusiveLiveProviders(env);
  const mode =
    env['FINANCIAL_INTELLIGENCE_V2_MODE'] ??
    (env['FINANCIAL_INTELLIGENCE_MODE'] === 'mock' ? 'mock' : 'disabled');
  if (mode === 'disabled') return undefined;
  if (mode === 'mock') return mockNarrativeProvider;
  if (
    mode !== 'bedrock' ||
    env['CI'] ||
    env['NODE_ENV'] === 'test' ||
    env['INTELLIGENCE_V2_EVALUATION_APPROVAL'] !== narrativeApproval
  )
    throw new Error('Invalid V2 intelligence configuration');
  const client = new BedrockRuntimeClient({
    ...sdkOptions,
    requestHandler: {
      socketTimeout: 160_000,
      requestTimeout: 160_000,
      throwOnRequestTimeout: true,
    },
  });
  return injectedNarrativeBedrockProvider(
    (command, signal) => client.send(command, { abortSignal: signal }),
    () => reserveNarrativeAttempt(narrativeLedgerDirectory),
    observe,
  );
}

export function narrativeConverseCommand(user: string) {
  return new ConverseCommand({
    modelId: profile,
    system: [{ text: narrativeInstruction }],
    messages: [{ role: 'user', content: [{ text: user }] }],
    inferenceConfig: { maxTokens: intelligenceGenerationTokens },
    outputConfig: {
      textFormat: {
        type: 'json_schema',
        structure: { jsonSchema: { name: narrativeGrammarName, schema: narrativeGrammar } },
      },
    },
  });
}
export function injectedNarrativeBedrockProvider(
  send: Parameters<typeof boundedIntelligenceTransport>[0],
  reserve: Parameters<typeof boundedIntelligenceTransport>[1],
  observe?: Parameters<typeof boundedIntelligenceTransport>[3],
): NarrativeProvider {
  return {
    origin: 'BEDROCK',
    identity: `${profile}:${narrativePromptVersion}`,
    order: boundedIntelligenceTransport<NarrativeInput>(
      send,
      reserve,
      narrativeConverseCommand,
      observe,
    ),
  };
}
