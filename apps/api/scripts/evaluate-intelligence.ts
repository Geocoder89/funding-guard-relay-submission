// Explicit owner-operated entry point. Never imported by the API executable.
import { intelligenceOutputSchema } from '@funding-guard/contracts';
import type { IntelligenceOrdering } from '@funding-guard/contracts';
import { configuredIntelligenceProvider } from '../src/application/intelligence-bedrock.js';
import type { IntelligenceTransportEvent } from '../src/application/intelligence-bedrock.js';
import type { OrderingRejectionEvent } from '../src/application/intelligence.js';
import { createIntelligenceRuntime } from '../src/application/intelligence.js';
import { intelligenceCaseIds, syntheticIntelligenceCase } from '../test/intelligence.corpus.js';

const args = process.argv.slice(2);
const name = intelligenceCaseIds.find((id) => id === args[1]);
if (args.length !== 2 || args[0] !== '--case' || !name)
  throw new Error('Supply exactly one --case from: ' + intelligenceCaseIds.join(', '));

const decision = syntheticIntelligenceCase(name);
let transport: IntelligenceTransportEvent | undefined;
const provider = configuredIntelligenceProvider(process.env, (event) => {
  transport = event;
});
if (provider?.origin !== 'BEDROCK')
  throw new Error('Explicit approved Bedrock intelligence configuration required');
// Native grammar compilation can outlast the interactive application deadline.
const runtime = createIntelligenceRuntime(Date.now, 150_000);
const read = async () => decision;
const request = { expectedSnapshotVersion: decision.snapshotVersion };
const baseline = await runtime('synthetic-evaluation', decision.id, request, read);
let selected: IntelligenceOrdering | undefined;
let orderingRejection: OrderingRejectionEvent | undefined;
const result = await runtime(
  'synthetic-evaluation',
  decision.id,
  request,
  read,
  {
    ...provider,
    async order(input, signal) {
      const raw = await provider.order(input, signal);
      try {
        const parsed = intelligenceOutputSchema.safeParse(JSON.parse(raw));
        if (parsed.success) selected = parsed.data;
      } catch {
        /* The runtime is the authority for accepting or rejecting the ordering. */
      }
      return raw;
    },
  },
  (event) => {
    orderingRejection = event;
  },
);
const success = result.origin === 'BEDROCK';
const sameFacts = JSON.stringify(result.facts) === JSON.stringify(baseline.facts);
const warningsPreserved = baseline.mandatoryWarnings.every((w) =>
  result.mandatoryWarnings.some((actual) => actual.id === w.id && actual.text === w.text),
);
const report = transport as IntelligenceTransportEvent | undefined;
console.log(
  JSON.stringify({
    case: name,
    origin: result.origin,
    focus: result.focus,
    fallbackReason: result.fallbackReason,
    orderingRejection: orderingRejection ?? null,
    groundedOrderingAccepted: success,
    financialFactsMatchDeterministicBaseline: sameFacts,
    mandatoryWarningsPreserved: warningsPreserved,
    selectedClaimIds: success ? (selected?.claimIds ?? []) : [],
    renderedOrder: result.sections.map(({ id, kind, scope }) => ({ id, kind, scope })),
    deterministicOrder: baseline.sections.map(({ id, kind, scope }) => ({ id, kind, scope })),
    prioritizationRelevance: 'REQUIRES_HUMAN_REVIEW',
    transport: report ?? null,
    estimatedUsd:
      report?.inputTokens != null && report.outputTokens !== null
        ? (report.inputTokens * 1.1 + report.outputTokens * 5.5) / 1e6
        : null,
  }),
);
if (!success || !sameFacts || !warningsPreserved) process.exitCode = 1;
