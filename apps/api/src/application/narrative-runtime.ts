import {
  narrativeRequestSchema,
  narrativeResponseSchema,
  narrativeResponseVersion,
} from '@funding-guard/contracts';
import type { IntelligenceFallbackReason, SavedDecision } from '@funding-guard/contracts';
import {
  baselineOrdering,
  canonicalNarrativeJson,
  narrativeGrammar,
  narrativeGrammarName,
  narrativeInstruction,
  narrativePromptVersion,
  narrativeProtocol,
  prepareDecisionNarrative,
  renderDecisionNarrative,
  validateNarrativeOrdering,
} from './narrative.js';
import type { NarrativeInput, NarrativeOrdering } from './narrative.js';
import { IntelligenceProviderError } from './intelligence.js';
import { createIntelligenceWork } from './intelligence-work.js';

import type { OrderingRejection } from './intelligence.js';
export interface NarrativeRejectionEvent {
  protocol: typeof narrativeProtocol;
  origin: NarrativeProvider['origin'];
  reason: OrderingRejection;
}
export interface NarrativeProvider {
  hostedDeadlineMs?: number;
  readonly origin: 'MOCK' | 'BEDROCK';
  readonly identity: string;
  readonly cacheProvenance?: true;
  order(input: NarrativeInput, signal: AbortSignal, logicalIntent?: string): Promise<string>;
}
export function fixtureNarrativeOrdering(input: {
  emphasis: readonly { category: string; ref: string; dependency: string | null }[];
  review: readonly { kind: string; ref: string }[];
}) {
  const option =
    input.emphasis.find((e) => e.category === 'RECEIPT_EXPOSURE') ?? input.emphasis[0]!;
  const review = input.review.find((e) => e.kind === 'EVIDENCE') ?? input.review[0];
  return JSON.stringify({
    version: narrativeProtocol,
    emphasis: option.ref,
    dependency: option.dependency,
    review: review?.ref ?? null,
  });
}
export const mockNarrativeProvider: NarrativeProvider = {
  identity: 'mock-narrative-v2',
  origin: 'MOCK',
  async order(input) {
    return fixtureNarrativeOrdering(input);
  },
};

type Result = NarrativeOrdering | IntelligenceFallbackReason;
export function createNarrativeRuntime(
  now = Date.now,
  deadlineMs = 25_000,
  work = createIntelligenceWork(),
) {
  return async function narrative(
    businessId: string,
    id: string,
    raw: unknown,
    read: (version: number) => Promise<SavedDecision>,
    provider?: NarrativeProvider,
    observeRejection?: (event: NarrativeRejectionEvent) => void,
  ) {
    const request = narrativeRequestSchema.parse(raw);
    const fresh = () => read(request.expectedSnapshotVersion);
    const decision = await fresh();
    const prepared = prepareDecisionNarrative(decision, request.comparisonPlanId);
    const { facts } = prepared;
    const key = canonicalNarrativeJson([
      businessId,
      id,
      facts.snapshotVersion,
      facts.policyVersion,
      facts.engineVersion,
      facts.comparison?.plan.planId ?? null,
      provider?.origin,
      provider?.identity,
      narrativeProtocol,
      narrativePromptVersion,
      narrativeInstruction,
      narrativeGrammarName,
      narrativeGrammar,
      prepared.digest,
    ]);
    let reused = false;
    async function arrange(): Promise<Result | null> {
      if (request.mode === 'BASELINE') return null;
      if (!provider) return 'PROVIDER_DISABLED';
      if (prepared.tooLarge) return 'INPUT_LIMIT';
      // Serialize before dispatch. Providers receive an isolated copy without the canonical map.
      const wire = canonicalNarrativeJson(prepared.input);
      return work.run(
        key,
        now,
        provider.hostedDeadlineMs ?? deadlineMs,
        fresh,
        async (signal) => {
          let answer: string;
          try {
            answer = await provider.order(JSON.parse(wire) as NarrativeInput, signal, key);
          } catch (error) {
            return error instanceof IntelligenceProviderError
              ? error.reason
              : 'PROVIDER_UNAVAILABLE';
          }
          if (signal.aborted) return 'PROVIDER_TIMEOUT';
          const accepted = validateNarrativeOrdering(answer, prepared);
          if (typeof accepted !== 'string') return accepted;
          try {
            observeRejection?.({
              protocol: narrativeProtocol,
              origin: provider.origin,
              reason: accepted,
            });
          } catch {
            /* Diagnostics must not affect deterministic fallback. */
          }
          return 'INVALID_OUTPUT';
        },
        () => {
          reused = true;
        },
      );
    }
    const result = await arrange();
    try {
      await fresh();
    } catch (error) {
      work.invalidate(key);
      throw error;
    }
    const success = result !== null && typeof result !== 'string';
    const response = narrativeResponseSchema.safeParse({
      ...renderDecisionNarrative(
        prepared,
        success ? result : baselineOrdering(prepared),
        success ? provider!.origin : 'DETERMINISTIC',
        typeof result === 'string' ? result : null,
      ),
      version: narrativeResponseVersion,
      ...(success && reused && provider?.cacheProvenance ? { cache: 'REUSED' } : {}),
    });
    if (!response.success) {
      work.invalidate(key);
      throw Error('Invalid server-generated narrative response');
    }
    return response.data;
  };
}
