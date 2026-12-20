import { readFileSync } from 'node:fs';
import { evaluateSnapshot } from '@funding-guard/domain';
import type { PortfolioResponse } from '@funding-guard/contracts';
export function portfolioFixture(): PortfolioResponse {
  const input: unknown = JSON.parse(
    readFileSync(new URL('../../../fixtures/portfolios/main.json', import.meta.url), 'utf8'),
  );
  const evaluation = evaluateSnapshot(input);
  if (!evaluation.valid) throw new Error('Invalid test fixture');
  return {
    snapshot: evaluation.snapshot,
    evaluation,
    obligationRevisions: evaluation.snapshot.obligations.map((o) => ({
      obligationId: o.id,
      currentRevisionId: `${o.id}-revision-1`,
    })),
  };
}
