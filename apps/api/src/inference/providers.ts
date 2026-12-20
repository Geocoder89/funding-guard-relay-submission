import { excerptOutputSchema, hostedLiveDeadlines } from '@funding-guard/contracts';
import { ApplicationError } from '../application/errors.js';
import { IntelligenceProviderError } from '../application/intelligence.js';
import type { ExtractionProvider } from '../application/extraction-provider.js';
import type { NarrativeProvider } from '../application/narrative-runtime.js';
import { brokerClient } from './broker.js';
import { InferenceDenied } from './ledger.js';
import type { SessionScope } from './ledger.js';
import { narrativePayload, sha } from './policy.js';
import { profile } from '../application/bedrock.js';

export type HostedInference = ReturnType<typeof hostedInference>;
export function hostedInference(
  socket: string,
  extraction: boolean,
  narrative: boolean,
  origin: 'MOCK' | 'BEDROCK' = 'MOCK',
) {
  const run = brokerClient(socket);
  return {
    extraction: extraction ? origin : undefined,
    providers(scope: SessionScope) {
      const extract: ExtractionProvider | undefined = extraction
        ? {
            origin,
            ...(origin === 'BEDROCK'
              ? { configuredProfile: profile, hostedDeadlineMs: hostedLiveDeadlines.application }
              : {}),
            excerpts: true,
            async infer(input) {
              try {
                if (!input.logicalIntent || input.schema !== excerptOutputSchema)
                  throw new InferenceDenied('BOUND');
                const result = await run(
                  {
                    scope,
                    origin,
                    intent: sha(input.logicalIntent),
                    request: { operation: 'EXTRACTION', payload: input.payload },
                  },
                  input.signal,
                );
                return {
                  raw: result.raw,
                  model: null,
                  inputTokens: result.input,
                  outputTokens: result.output,
                  ...('origin' in result
                    ? {
                        transport: {
                          preflightMethod: 'approved-risk-envelope' as const,
                          preflightTokens: null,
                          requestBytes: result.requestBytes,
                          latencyMs: result.latencyMs,
                          stopReason: result.stopReason,
                        },
                        ...(result.failure
                          ? {
                              failure: {
                                outcome: result.failure,
                                code: 'PROVIDER_OUTPUT_UNUSABLE',
                              },
                            }
                          : {}),
                      }
                    : {}),
                };
              } catch (error) {
                switch (error instanceof InferenceDenied ? error.code : 'UNKNOWN') {
                  case 'QUOTA':
                    throw new ApplicationError(429, 'AI_QUOTA_EXHAUSTED');
                  case 'PREVIOUS':
                    throw new ApplicationError(409, 'AI_PREVIOUS_ATTEMPT');
                  case 'BUSY':
                    throw new ApplicationError(429, 'EXTRACTION_BUSY');
                  case 'BOUND':
                    throw new ApplicationError(422, 'AI_BOUND_UNAVAILABLE');
                  case 'CLOSED':
                  case 'ACCESS':
                    throw new ApplicationError(503, 'AI_AUTHORIZATION_UNAVAILABLE');
                  default:
                    throw new ApplicationError(503, 'AI_OUTCOME_UNKNOWN');
                }
              }
            },
          }
        : undefined;
      const order: NarrativeProvider | undefined = narrative
        ? {
            origin,
            cacheProvenance: true,
            ...(origin === 'BEDROCK' ? { hostedDeadlineMs: hostedLiveDeadlines.application } : {}),
            identity:
              origin === 'BEDROCK' ? profile + ':hosted-risk-v1' : 'hosted-mock-narrative-v2',
            async order(input, signal, logicalIntent) {
              try {
                if (!logicalIntent) throw new InferenceDenied('BOUND');
                const result = await run(
                  { scope, origin, intent: sha(logicalIntent), request: narrativePayload(input) },
                  signal,
                );
                if (!result.raw || ('origin' in result && result.failure))
                  throw new IntelligenceProviderError('INVALID_OUTPUT');
                return result.raw;
              } catch (error) {
                if (error instanceof IntelligenceProviderError) throw error;
                const code = error instanceof InferenceDenied ? error.code : 'UNKNOWN';
                throw new IntelligenceProviderError(
                  code === 'QUOTA'
                    ? 'PROVIDER_QUOTA'
                    : code === 'PREVIOUS'
                      ? 'PROVIDER_PREVIOUS_ATTEMPT'
                      : code === 'BUSY'
                        ? 'PROVIDER_BUSY'
                        : code === 'BOUND'
                          ? 'INPUT_LIMIT'
                          : 'PROVIDER_UNAVAILABLE',
                );
              }
            },
          }
        : undefined;
      return { extract, order };
    },
  };
}
