import { compareIds } from './funding.js';
import { checkedSum } from './money.js';
import type {
  DependencyEdge,
  DownstreamExposure,
  ExposureChanges,
  FinancialSnapshot,
  PortfolioFunding,
  ReceiptExposure,
} from './types.js';

/** Internal: endpoints have already been validated. Kahn visits every component. */
export function hasDependencyCycle(edges: readonly DependencyEdge[]): boolean {
  const incoming = new Map<string, number>();
  const outgoing = new Map<string, string[]>();
  for (const edge of edges) {
    incoming.set(edge.fromNodeId, incoming.get(edge.fromNodeId) ?? 0);
    incoming.set(edge.toNodeId, (incoming.get(edge.toNodeId) ?? 0) + 1);
    const next = outgoing.get(edge.fromNodeId) ?? [];
    next.push(edge.toNodeId);
    outgoing.set(edge.fromNodeId, next);
  }
  const queue = [...incoming.keys()].filter((id) => incoming.get(id) === 0);
  for (let i = 0; i < queue.length; i++) {
    for (const next of outgoing.get(queue[i]!) ?? []) {
      const remaining = incoming.get(next)! - 1;
      incoming.set(next, remaining);
      if (remaining === 0) queue.push(next);
    }
  }
  return queue.length !== incoming.size;
}

function receiptExposure(snapshot: FinancialSnapshot, ids: ReadonlySet<string>): ReceiptExposure {
  const receipts = snapshot.expectedReceipts.filter((receipt) => ids.has(receipt.id));
  return {
    receiptIds: receipts.map((receipt) => receipt.id).sort(compareIds),
    totalAmountCents: checkedSum(receipts.map((receipt) => receipt.amountCents)),
  };
}

/** Internal: validated snapshot and its funding result; no payment allocation is inferred. */
export function analyzeExposure(
  snapshot: FinancialSnapshot,
  funding: PortfolioFunding,
): DownstreamExposure {
  const candidates = new Set(
    funding.accounts
      .filter((account) => account.obligationShortfallCents > 0)
      .flatMap((account) => account.includedObligationIds),
  );
  const origins = snapshot.obligations
    .filter((bill) => candidates.has(bill.id) && bill.outstandingAmountCents > 0)
    .map((bill) => bill.id)
    .sort(compareIds);
  const milestones = new Map(snapshot.milestones.map((milestone) => [milestone.id, milestone]));
  const receipts = new Map(snapshot.expectedReceipts.map((receipt) => [receipt.id, receipt]));
  const outgoing = new Map<string, DependencyEdge[]>();
  for (const edge of snapshot.dependencies) {
    const next = outgoing.get(edge.fromNodeId) ?? [];
    next.push(edge);
    outgoing.set(edge.fromNodeId, next);
  }
  const visited = new Set(origins);
  const queue = [...origins];
  const affectedMilestones = new Set<string>();
  const affectedReceipts = new Set<string>();
  const dependencies: DependencyEdge[] = [];
  for (let i = 0; i < queue.length; i++) {
    for (const edge of outgoing.get(queue[i]!) ?? []) {
      if (edge.toNodeType === 'MILESTONE') {
        if (milestones.get(edge.toNodeId)?.status === 'COMPLETED') continue;
        affectedMilestones.add(edge.toNodeId);
      } else {
        if (receipts.get(edge.toNodeId)?.status !== 'EXPECTED') continue;
        affectedReceipts.add(edge.toNodeId);
      }
      // Keep every active incoming edge, even when its destination was already visited.
      dependencies.push(edge);
      if (!visited.has(edge.toNodeId)) {
        visited.add(edge.toNodeId);
        queue.push(edge.toNodeId);
      }
    }
  }
  return {
    potentiallyAffectedObligationIds: origins,
    affectedMilestoneIds: [...affectedMilestones].sort(compareIds),
    receipts: receiptExposure(snapshot, affectedReceipts),
    dependencies: dependencies.sort((a, b) => compareIds(a.id, b.id)),
  };
}

export function compareExposure(
  snapshot: FinancialSnapshot,
  before: DownstreamExposure,
  after: DownstreamExposure,
): ExposureChanges {
  const baseline = new Set(before.receipts.receiptIds);
  const proposed = new Set(after.receipts.receiptIds);
  return {
    newlyExposed: receiptExposure(
      snapshot,
      new Set([...proposed].filter((id) => !baseline.has(id))),
    ),
    preExistingRemaining: receiptExposure(
      snapshot,
      new Set([...proposed].filter((id) => baseline.has(id))),
    ),
    noLongerIdentified: receiptExposure(
      snapshot,
      new Set([...baseline].filter((id) => !proposed.has(id))),
    ),
  };
}
