import type { StorageGuard } from '../operations/guards.js';
import type { PrismaClient } from '../generated/prisma/client.js';
import type { HistoryQuery } from '@funding-guard/contracts';
import {
  currentDecision,
  portfolio,
  evaluateDecision,
  selectDecision,
  decisionHistory,
  decisionDetail,
} from './decisions.js';
import { submitEvidence, reviewEvidence, evidenceHistory } from './evidence.js';
import { createExtractionActivity, submitExtraction } from './extraction.js';
import type { ExtractionProvider } from './extraction-provider.js';
import { createIntelligenceRuntime } from './intelligence.js';
import type { IntelligenceProvider, OrderingRejectionEvent } from './intelligence.js';
import { createNarrativeRuntime } from './narrative-runtime.js';
import type { NarrativeProvider, NarrativeRejectionEvent } from './narrative-runtime.js';
import { createIntelligenceWork } from './intelligence-work.js';
const intelligenceWork = createIntelligenceWork();
const narrative = createNarrativeRuntime(Date.now, 25_000, intelligenceWork);
const intelligence = createIntelligenceRuntime(Date.now, 25_000, intelligenceWork);
export function createServices(
  client: PrismaClient,
  businessId = 'business-demo',
  provider?: ExtractionProvider,
  intelligenceProvider?: IntelligenceProvider,
  observeIntelligenceRejection?: (event: OrderingRejectionEvent | NarrativeRejectionEvent) => void,
  narrativeProvider?: NarrativeProvider,
  isolated = false,
  extractionDeadline?: number,
  storage?: StorageGuard,
) {
  // Hosted instances are created once per registry entry and generation.
  const scopedWork = isolated ? createIntelligenceWork() : undefined;
  const explain = scopedWork
    ? createIntelligenceRuntime(Date.now, 25_000, scopedWork)
    : intelligence;
  const narrate = scopedWork ? createNarrativeRuntime(Date.now, 25_000, scopedWork) : narrative;
  const activity = isolated ? createExtractionActivity(extractionDeadline) : undefined;
  return {
    portfolio: async (hostedExtraction?: ExtractionProvider['origin']) => ({
      ...(await portfolio(client, businessId)),
      extractionMode: hostedExtraction ?? provider?.origin ?? ('DISABLED' as const),
    }),
    extract: (input: unknown, hostedProvider?: ExtractionProvider) =>
      submitExtraction(
        client,
        businessId,
        input,
        hostedProvider ?? provider,
        undefined,
        activity,
        storage,
      ),
    intelligence: (id: string, input: unknown) =>
      explain(
        businessId,
        id,
        input,
        (version) => currentDecision(client, businessId, id, version),
        intelligenceProvider,
        observeIntelligenceRejection,
      ),
    narrative: (id: string, input: unknown, hostedProvider?: NarrativeProvider) =>
      narrate(
        businessId,
        id,
        input,
        (version) => currentDecision(client, businessId, id, version),
        hostedProvider ?? narrativeProvider,
        observeIntelligenceRejection,
      ),
    evaluate: (input: unknown) => evaluateDecision(client, businessId, input, storage),
    select: (id: string, key: string, input: unknown) =>
      selectDecision(client, businessId, id, key, input, storage),
    decisions: (query: HistoryQuery) => decisionHistory(client, businessId, query),
    decision: (id: string) => decisionDetail(client, businessId, id),
    evidence: (query: HistoryQuery) => evidenceHistory(client, businessId, query),
    submit: (input: unknown) => submitEvidence(client, businessId, input, storage),
    review: (id: string, input: unknown) => reviewEvidence(client, businessId, id, input),
  };
}
export type ApiServices = ReturnType<typeof createServices>;
