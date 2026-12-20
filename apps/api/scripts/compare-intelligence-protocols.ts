// Local analysis only. Optional input is an exported array of saved synthetic browser decisions.
import { readFileSync } from 'node:fs';
import type { SavedDecision } from '@funding-guard/contracts';
import { intelligenceConverseCommand } from '../src/application/intelligence-bedrock.js';
import { prepareIntelligenceOrdering } from '../src/application/intelligence.js';
import { intelligenceCaseIds, syntheticIntelligenceCase } from '../test/intelligence.corpus.js';
import {
  deterministicNarrative,
  narrativeGrammar,
  narrativeInstruction,
  prepareNarrative,
  validateNarrative,
} from './intelligence-v2/prototype.js';

export function compareProtocols(decision: SavedDecision) {
  const v1 = prepareIntelligenceOrdering(decision);
  const v1Command = intelligenceConverseCommand(JSON.stringify(v1.input)).input;
  const v2 = prepareNarrative(decision);
  if (!v2) throw new Error('Prototype package exceeds bounds');
  const v2Command = {
    ...v1Command,
    system: [{ text: narrativeInstruction }],
    messages: [{ role: 'user', content: [{ text: JSON.stringify(v2.input) }] }],
    outputConfig: {
      textFormat: {
        type: 'json_schema',
        structure: {
          jsonSchema: { name: 'decision_narrative_v2_prototype', schema: narrativeGrammar },
        },
      },
    },
  };
  const baseline = deterministicNarrative(v2);
  const narrative = validateNarrative(JSON.stringify(baseline), v2, decision.snapshotVersion);
  if (!narrative.ok) throw new Error('Invalid deterministic narrative');
  const v1Success = {
    version: v1.input.version,
    focus: 'PROPOSAL',
    claimIds: v1.input.claims
      .filter((c) => c.scope === 'PROPOSAL')
      .slice(0, 12)
      .map((c) => c.id),
  };
  return {
    snapshotVersion: decision.snapshotVersion,
    v1Bytes: Buffer.byteLength(JSON.stringify(v1Command)),
    v2Bytes: Buffer.byteLength(JSON.stringify(v2Command)),
    v1References: v1.input.claims.length,
    v2References: v2.references.length,
    v1RefChars: v1.input.claims[0]?.id.length ?? 0,
    v2MaxRefChars: Math.max(...v2.references.map((r) => r.ref.length)),
    v1Mandatory: v1.catalogue.filter((c) => c.mandatory).length,
    v1DeterministicProposalOrder: v1Success.claimIds.map(
      (id) => v1.catalogue.find((c) => c.id === id)?.kind,
    ),
    v2Mandatory:
      narrative.mandatory.length + narrative.sections.filter((s) => s.claim.mandatory).length,
    narrative: narrative.sections.map(({ role, claim }) => [
      role,
      claim.kind,
      claim.scope,
      claim.factPaths,
    ]),
  };
}

const args = process.argv.slice(2);
if (args.length > 1) throw new Error('Supply at most one saved synthetic decision export');
for (const id of intelligenceCaseIds)
  console.log(JSON.stringify({ case: id, ...compareProtocols(syntheticIntelligenceCase(id)) }));
if (args[0]) {
  const cases = JSON.parse(readFileSync(args[0], 'utf8')) as {
    label: string;
    decision: SavedDecision;
  }[];
  for (const { label, decision } of cases)
    console.log(JSON.stringify({ case: label, ...compareProtocols(decision) }));
}
