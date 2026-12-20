import { createHash } from 'node:crypto';
import {
  intelligenceOutputSchema,
  intelligenceRequestSchema,
  intelligenceResponseSchema,
  intelligenceResponseVersion,
  intelligenceVersion,
} from '@funding-guard/contracts';
import type {
  IntelligenceFallbackReason,
  IntelligenceOrdering,
  IntelligenceResponse,
  SavedDecision,
} from '@funding-guard/contracts';
import { buildIntelligenceFacts } from './intelligence-facts.js';
import { buildClaims } from './intelligence-claims.js';
import { createIntelligenceWork } from './intelligence-work.js';

const promptVersion = 'claim-order-v1';

type Claim = ReturnType<typeof buildClaims>[number];
type ProviderInput = {
  version: typeof intelligenceVersion;
  facts: ReturnType<typeof buildIntelligenceFacts>;
  claims: Omit<Claim, 'text'>[];
};
export interface IntelligenceProvider {
  readonly origin: 'MOCK' | 'BEDROCK';
  readonly identity: string;
  order(input: ProviderInput, signal: AbortSignal): Promise<string>;
}
export const mockIntelligenceProvider: IntelligenceProvider = {
  origin: 'MOCK',
  identity: 'mock-order-v1',
  async order({ claims }) {
    return JSON.stringify({
      version: intelligenceVersion,
      focus: 'PROPOSAL',
      claimIds: claims
        .filter((c) => c.scope === 'PROPOSAL')
        .slice(0, 12)
        .map((c) => c.id),
    });
  },
};
export class IntelligenceProviderError extends Error {
  constructor(readonly reason: IntelligenceFallbackReason) {
    super(reason);
  }
}
type Result = IntelligenceOrdering | IntelligenceFallbackReason;
export type OrderingRejection =
  | 'OUTPUT_LIMIT'
  | 'INVALID_JSON'
  | 'INVALID_SCHEMA'
  | 'UNKNOWN_CLAIM'
  | 'DUPLICATE_CLAIM'
  | 'UNSUPPORTED_SCOPE'
  | 'MISSING_COVERAGE'
  | 'INVALID_NARRATIVE_STRUCTURE';

export interface OrderingRejectionEvent {
  protocol: typeof intelligenceVersion;
  origin: IntelligenceProvider['origin'];
  reason: OrderingRejection;
}

export function prepareIntelligenceOrdering(decision: SavedDecision, comparisonPlanId?: string) {
  const facts = buildIntelligenceFacts(decision, comparisonPlanId);
  const catalogue = buildClaims(facts);
  const input: ProviderInput = {
    version: intelligenceVersion,
    facts,
    claims: catalogue.map(({ id, kind, scope, planId, factPaths, mandatory }) => ({
      id,
      kind,
      scope,
      planId,
      factPaths,
      mandatory,
    })),
  };
  return { facts, catalogue, input };
}

function validate(raw: string, input: ProviderInput): IntelligenceOrdering | OrderingRejection {
  if (typeof raw !== 'string') return 'INVALID_SCHEMA';
  if (Buffer.byteLength(raw, 'utf8') > 4096) return 'OUTPUT_LIMIT';
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return 'INVALID_JSON';
  }
  const parsed = intelligenceOutputSchema.safeParse(json);
  if (!parsed.success) return 'INVALID_SCHEMA';
  const { claimIds, focus } = parsed.data;
  const selected = claimIds.map((id) => input.claims.find((c) => c.id === id));
  if (selected.some((c) => !c)) return 'UNKNOWN_CLAIM';
  if (new Set(claimIds).size !== claimIds.length) return 'DUPLICATE_CLAIM';
  if (selected.some((c) => c!.scope !== focus && c!.scope !== 'DECISION'))
    return 'UNSUPPORTED_SCOPE';
  const required = focus === 'PROPOSAL' ? 'OBJECTIVE' : 'COMPARISON';
  if (!selected.some((c) => c?.kind === required)) return 'MISSING_COVERAGE';
  return parsed.data;
}

export function createIntelligenceRuntime(
  now = Date.now,
  deadlineMs = 25_000,
  work = createIntelligenceWork(),
) {
  return async function intelligence(
    businessId: string,
    id: string,
    input: unknown,
    read: (version: number) => Promise<SavedDecision>,
    provider?: IntelligenceProvider,
    observeRejection?: (event: OrderingRejectionEvent) => void,
  ) {
    const request = intelligenceRequestSchema.parse(input);
    const fresh = () => read(request.expectedSnapshotVersion);
    const decision = await fresh();
    const {
      facts,
      catalogue,
      input: providerInput,
    } = prepareIntelligenceOrdering(decision, request.comparisonPlanId);
    const wire = JSON.stringify(providerInput);
    const key = JSON.stringify([
      businessId,
      id,
      facts.snapshotVersion,
      facts.policyVersion,
      facts.engineVersion,
      facts.comparison?.plan.planId ?? null,
      createHash('sha256').update(wire).digest('hex'),
      promptVersion,
      intelligenceVersion,
      provider?.origin,
      provider?.identity,
    ]);
    async function ordering(): Promise<Result> {
      if (!provider) return 'PROVIDER_DISABLED';
      if (Buffer.byteLength(wire, 'utf8') > 12 * 1024) return 'INPUT_LIMIT';
      return work.run(key, now, deadlineMs, fresh, async (signal) => {
        let raw: string;
        try {
          raw = await provider.order(JSON.parse(wire) as ProviderInput, signal);
        } catch (error) {
          return error instanceof IntelligenceProviderError ? error.reason : 'PROVIDER_UNAVAILABLE';
        }
        if (signal.aborted) return 'PROVIDER_TIMEOUT';
        const result = validate(raw, providerInput);
        if (typeof result !== 'string') return result;
        try {
          observeRejection?.({
            protocol: intelligenceVersion,
            origin: provider.origin,
            reason: result,
          });
        } catch {
          /* Diagnostics must not affect deterministic fallback. */
        }
        return 'INVALID_OUTPUT';
      });
    }
    const result = await ordering();
    try {
      await fresh();
    } catch (error) {
      work.invalidate(key);
      throw error;
    }
    const warnings = catalogue.filter((c) => c.mandatory);
    const sections =
      typeof result === 'string'
        ? catalogue
        : [
            ...result.claimIds.map((id) => catalogue.find((c) => c.id === id)!),
            ...warnings.filter((c) => !result.claimIds.includes(c.id)),
          ];
    const response: IntelligenceResponse = {
      decisionId: id,
      snapshotVersion: facts.snapshotVersion,
      comparisonPlanId: facts.comparison?.plan.planId ?? null,
      version: intelligenceResponseVersion,
      ...(typeof result === 'string'
        ? { origin: 'DETERMINISTIC' as const, focus: null, fallbackReason: result }
        : { origin: provider!.origin, focus: result.focus, fallbackReason: null }),
      sections,
      facts,
      mandatoryWarnings: warnings.filter(
        (c): c is Claim & { mandatory: true } =>
          c.mandatory && c.kind !== 'OBJECTIVE' && c.kind !== 'COMPARISON',
      ),
      limitations: [
        'Expected receipts are contingent and excluded from settled cash.',
        'Account gaps do not allocate unpaid amounts to individual obligations.',
        'Intelligence neither selects a plan nor changes financial state.',
      ],
    };
    if (!intelligenceResponseSchema.safeParse(response).success) {
      work.invalidate(key);
      throw new Error('Invalid server-generated intelligence response');
    }
    return response;
  };
}
