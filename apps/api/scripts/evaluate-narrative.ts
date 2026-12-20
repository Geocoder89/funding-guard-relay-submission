// Owner-operated one-case CLI. The API executable never imports this file.
import { configuredNarrativeProvider } from '../src/application/narrative-bedrock.js';
import { createNarrativeRuntime } from '../src/application/narrative-runtime.js';
import type { NarrativeRejectionEvent } from '../src/application/narrative-runtime.js';
import type { IntelligenceTransportEvent } from '../src/application/intelligence-bedrock.js';
import { canonicalNarrativeJson } from '../src/application/narrative.js';
import { intelligenceCaseIds, syntheticIntelligenceCase } from '../test/intelligence.corpus.js';

const args = process.argv.slice(2);
const name = intelligenceCaseIds.find((id) => id === args[1]);
if (args.length !== 2 || args[0] !== '--case' || !name)
  throw new Error('Supply exactly one --case from: ' + intelligenceCaseIds.join(', '));

const records: { transport?: IntelligenceTransportEvent; rejection?: NarrativeRejectionEvent } = {};
const provider = configuredNarrativeProvider(process.env, (event) => {
  records.transport = event;
});
if (provider?.origin !== 'BEDROCK')
  throw new Error('Explicit approved Bedrock V2 configuration required');

const decision = syntheticIntelligenceCase(name);
const runtime = createNarrativeRuntime(Date.now, 150_000);
const read = async () => decision;
const expectedSnapshotVersion = decision.snapshotVersion;
const baseline = await runtime(
  'synthetic-evaluation',
  decision.id,
  { mode: 'BASELINE', expectedSnapshotVersion },
  read,
);
const result = await runtime(
  'synthetic-evaluation',
  decision.id,
  { mode: 'EXPLAIN', expectedSnapshotVersion },
  read,
  provider,
  (event) => {
    records.rejection = event;
  },
);
const factsEqual = canonicalNarrativeJson(result.facts) === canonicalNarrativeJson(baseline.facts);
const warningsEqual =
  canonicalNarrativeJson(result.mandatoryWarnings) ===
  canonicalNarrativeJson(baseline.mandatoryWarnings);
const narrative = result.narrative;
const dependency = result.sections.find((claim) => claim.id === narrative.dependencyClaimId);
const review = result.sections.find((claim) => claim.id === narrative.reviewClaimId);
const grounded = result.origin === 'BEDROCK';
const usage = records.transport;
console.log(
  JSON.stringify({
    case: name,
    origin: result.origin,
    emphasis: narrative.emphasis,
    deterministicEmphasis: baseline.narrative.emphasis,
    emphasisChanged: narrative.emphasis !== baseline.narrative.emphasis,
    groundedNarrativeAccepted: grounded,
    authoritativeFactsEqual: factsEqual,
    mandatoryWarningsEqual: warningsEqual,
    dependencyAttribution: dependency
      ? { scope: dependency.scope, edgeCount: narrative.dependencyEdgeIds.length }
      : null,
    reviewCoverage: review
      ? { scope: review.scope, kind: review.kind, mandatory: review.mandatory }
      : null,
    fallbackReason: result.fallbackReason,
    rejectionReason: records.rejection?.reason ?? null,
    transport: usage ?? null,
    estimatedUsd:
      usage?.inputTokens != null && usage.outputTokens !== null
        ? (usage.inputTokens * 1.1 + usage.outputTokens * 5.5) / 1e6
        : null,
  }),
);
if (!grounded || !factsEqual || !warningsEqual) process.exitCode = 1;
