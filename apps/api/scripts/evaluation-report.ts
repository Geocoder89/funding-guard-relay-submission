import type { ExtractionProvenance } from '@funding-guard/contracts';
export function evaluationDeadline(operation: 'initialize' | 'evaluate') {
  return operation === 'initialize' ? 120000 : 25000;
}
export function evaluationUsage(m: ExtractionProvenance['metadata']) {
  return {
    configuredProfile: m.configuredProfile ?? null,
    preflightMethod:
      m.transport && 'preflightMethod' in m.transport ? m.transport.preflightMethod : null,
    requestBytes: m.transport && 'requestBytes' in m.transport ? m.transport.requestBytes : null,
    preflightTokens: m.transport?.preflightTokens ?? null,
    stopReason: m.transport?.stopReason ?? null,
    serviceLatencyMs: m.transport?.latencyMs ?? null,
    latencyMs: m.latencyMs,
    inputTokens: m.inputTokens,
    outputTokens: m.outputTokens,
    estimatedUsd:
      m.inputTokens === null || m.outputTokens === null
        ? null
        : (1.1 * m.inputTokens + 5.5 * m.outputTokens) / 1e6,
  };
}
