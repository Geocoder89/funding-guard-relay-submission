// Explicit CLI entry point only. Never imported by the HTTP server or test discovery.
import { bills, cases, supplierFollowUp, type Fields } from './evaluation-cases.js';
import { configuredProvider } from '../src/application/bedrock.js';
import { extract, resolveExcerpts } from '../src/application/extraction-provider.js';
import { evaluationDeadline, evaluationUsage } from './evaluation-report.js';
const operation = process.argv[2];
if (operation !== 'initialize' && operation !== 'evaluate')
  throw new Error('Choose initialize or evaluate explicitly');
let diagnostics = false;
let coldStart = false;
let target: (typeof cases)[number] | undefined;
const options = process.argv.slice(3);
for (let i = 0; i < options.length; i++) {
  if (options[i] === '--synthetic-failure-diagnostics' && !diagnostics) {
    diagnostics = true;
  } else if (options[i] === '--cold-start' && operation === 'evaluate' && !coldStart) {
    coldStart = true;
  } else if (options[i] === '--case' && operation === 'evaluate' && !target) {
    const id = options[++i];
    target = [...cases, supplierFollowUp].find((c) => c.id === id);
    if (!target) throw new Error('Expected a known synthetic case ID');
  } else throw new Error('Unknown or conflicting evaluation option');
}
if (coldStart && !target) throw new Error('The --cold-start option requires an explicit --case');
const provider = configuredProvider(process.env);
if (provider?.origin !== 'BEDROCK')
  throw new Error('Approved Bedrock evaluation configuration required');
const selected = target ? [target] : operation === 'initialize' ? cases.slice(0, 1) : cases;
for (const c of selected) {
  const result = await extract(
    provider,
    {
      expectedProvider: 'BEDROCK',
      expectedSnapshotVersion: 1,
      sourceType: 'SUPPLIER_EMAIL',
      sourceReference: c.id,
      originalText: c.source,
      observedAt: '2026-11-26T12:00:00Z',
    },
    bills,
    AbortSignal.timeout(evaluationDeadline(coldStart ? 'initialize' : operation)),
  );
  const { metadata: m, rawOutput } = result.provenance;
  const resolved = resolveExcerpts(rawOutput ?? '', c.source);
  const candidates = resolved.providerOutput?.candidates ?? [];
  const remaining = candidates.map((candidate, index) => ({ candidate, index }));
  const comparisons = c.fields.map((label) => {
    const index = remaining.findIndex(
      ({ candidate }) =>
        candidate.candidateObligationId === label.candidateObligationId &&
        candidate.amountMeaning === label.amountMeaning,
    );
    const match = index < 0 ? undefined : remaining.splice(index, 1)[0];
    const compare = (actual: Fields | undefined) =>
      Object.fromEntries(
        (Object.keys(label) as (keyof Fields)[]).map((key) => [key, actual?.[key] === label[key]]),
      );
    return {
      raw: compare(match?.candidate),
      normalized: compare(match && m.validated?.candidates[match.index]),
    };
  });
  const rawFieldMatches = comparisons.map((row) => row.raw);
  const normalizedFieldMatches = m.validated ? comparisons.map((row) => row.normalized) : null;
  const spansValid = candidates.length > 0 && resolved.normalized !== null;
  const projected = m.outcome === 'EXTRACTED';
  console.log(
    JSON.stringify({
      id: c.id,
      promptVersion: m.promptVersion,
      schemaVersion: m.schemaVersion,
      outcome: m.outcome,
      findings: m.findings,
      rawFieldMatches,
      normalizedFieldMatches,
      unexpectedCandidates: remaining.length,
      spansValid,
      contextRecovery: m.contextRecovery ?? null,
      projected,
      expectedProjection: c.project,
      ...evaluationUsage(m),
    }),
  );
  if (
    m.inputTokens === null ||
    m.outputTokens === null ||
    !['EXTRACTED', 'NEEDS_RESOLUTION'].includes(m.outcome) ||
    projected !== c.project ||
    ((target || c.id === 'clear') &&
      (!spansValid ||
        remaining.length ||
        !normalizedFieldMatches?.every((f) => Object.values(f).every(Boolean))))
  ) {
    if (diagnostics)
      console.error(
        JSON.stringify({ caseId: c.id, rawOutput, spanDiagnostics: resolved.diagnostics }),
      );
    throw new Error('Evaluation stopped at ' + c.id);
  }
}
