import type { StorageGuard } from '../operations/guards.js';
import { createHash, randomUUID } from 'node:crypto';
import {
  evaluationRequestSchema,
  selectionRequestSchema,
  idempotencyKeySchema,
} from '@funding-guard/contracts';
import type {
  DecisionInputs,
  DecisionResults,
  StoredPlan,
  SavedDecision,
  SelectionRequest,
  SelectionResponse,
  DecisionDetail,
  HistoryQuery,
  PortfolioResponse,
  HistoryResponse,
} from '@funding-guard/contracts';
import {
  evaluateSnapshot,
  evaluateTransfers,
  generateFundingAlternatives,
  ENGINE_VERSION,
  checkedAdd,
} from '@funding-guard/domain';
import type { Transfer } from '@funding-guard/domain';
import type {
  Prisma,
  PrismaClient,
  DecisionEvaluation,
  DecisionSelection,
  Business,
} from '../generated/prisma/client.js';
import {
  readFinancialSnapshot,
  readFinancialState,
  snapshotInTransaction,
} from '../persistence/snapshot.js';
import { databaseDate, dateOnly, safeInteger } from '../persistence/conversions.js';
import { withBusinessLock, expectVersion } from './transaction.js';
import { fail } from './errors.js';
import { pageWhere, pageResult } from './history.js';

const json = (value: unknown): Prisma.InputJsonValue =>
  JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
export function canonicalTransfers(transfers: readonly Transfer[]): Transfer[] {
  const amounts = new Map<string, Transfer>();
  for (const t of transfers) {
    const key = JSON.stringify([t.sourceAccountId, t.destinationAccountId]);
    const prior = amounts.get(key);
    amounts.set(key, { ...t, amountCents: checkedAdd(prior?.amountCents ?? 0, t.amountCents) });
  }
  return [...amounts.values()].sort((a, b) =>
    a.sourceAccountId < b.sourceAccountId
      ? -1
      : a.sourceAccountId > b.sourceAccountId
        ? 1
        : a.destinationAccountId < b.destinationAccountId
          ? -1
          : a.destinationAccountId > b.destinationAccountId
            ? 1
            : 0,
  );
}
export function planId(transfers: readonly Transfer[]): string {
  return createHash('sha256')
    .update(
      JSON.stringify(
        canonicalTransfers(transfers).map((t) => [
          t.sourceAccountId,
          t.destinationAccountId,
          t.amountCents,
        ]),
      ),
    )
    .digest('hex');
}
export function selectionHash(decisionId: string, request: SelectionRequest): string {
  return createHash('sha256')
    .update(
      JSON.stringify([
        decisionId,
        request.planId,
        request.expectedSnapshotVersion,
        request.acknowledgements.residualPortfolioGaps,
      ]),
    )
    .digest('hex');
}
function savedDecision(row: DecisionEvaluation): SavedDecision {
  return {
    id: row.id,
    snapshotVersion: safeInteger(row.snapshotVersion),
    policyVersion: safeInteger(row.policyVersion),
    engineVersion: row.engineVersion,
    asOf: dateOnly(row.asOf),
    horizonEnd: dateOnly(row.horizonEnd),
    recordedAt: row.recordedAt.toISOString(),
    inputs: row.inputs as unknown as DecisionInputs,
    results: row.results as unknown as DecisionResults,
  };
}
function selectionResponse(row: DecisionSelection): SelectionResponse {
  const acknowledgements = selectionRequestSchema.shape.acknowledgements.parse(
    row.acknowledgements,
  );
  return {
    id: row.id,
    decisionId: row.decisionId,
    planId: row.planId,
    selectedAt: row.selectedAt.toISOString(),
    acknowledgements,
    simulated: true,
  };
}
export async function portfolio(
  client: PrismaClient,
  businessId: string,
): Promise<PortfolioResponse> {
  const state = await readFinancialState(client, businessId);
  return { ...state, evaluation: evaluateSnapshot(state.snapshot) };
}
export async function evaluateDecision(
  client: PrismaClient,
  businessId: string,
  input: unknown,
  storage?: StorageGuard,
): Promise<SavedDecision> {
  const request = evaluationRequestSchema.parse(input);
  const snapshot = await readFinancialSnapshot(client, businessId);
  const original = evaluateTransfers(snapshot, { transfers: request.transfers });
  const alternatives =
    request.alternativeDestinationAccountId === null
      ? null
      : generateFundingAlternatives(snapshot, {
          destinationAccountId: request.alternativeDestinationAccountId,
        });
  const plans: StoredPlan[] = [];
  const addPlan = (transfers: readonly Transfer[], role: 'ORIGINAL' | 'ALTERNATIVE') => {
    const id = planId(transfers);
    const existing = plans.find((p) => p.id === id);
    if (existing) existing.roles.push(role);
    else plans.push({ id, transfers: canonicalTransfers(transfers), roles: [role] });
  };
  if (original.valid && original.transfers.length) addPlan(original.transfers, 'ORIGINAL');
  if (alternatives?.valid)
    for (const candidate of alternatives.candidates) addPlan(candidate.transfers, 'ALTERNATIVE');
  const save = (db: Prisma.TransactionClient) =>
    db.decisionEvaluation.create({
      data: {
        businessId,
        id: randomUUID(),
        snapshotVersion: BigInt(snapshot.version),
        policyVersion: BigInt(snapshot.policy.version),
        engineVersion: ENGINE_VERSION,
        asOf: databaseDate(snapshot.asOf),
        horizonEnd: databaseDate(snapshot.horizonEnd),
        inputs: json({ snapshot, request }),
        results: json({ original, alternatives, plans }),
      },
    });
  const row = storage
    ? await withBusinessLock(client, businessId, async (tx) => {
        await storage(tx, businessId, 'evaluation');
        return save(tx);
      })
    : await save(client);
  return savedDecision(row);
}
function requireCompatibleDecision(
  saved: SavedDecision,
  business: Pick<Business, 'currentPolicyVersion' | 'currency' | 'asOf' | 'horizonEnd'>,
) {
  if (
    saved.engineVersion !== ENGINE_VERSION ||
    BigInt(saved.policyVersion) !== business.currentPolicyVersion ||
    saved.inputs.snapshot.currency !== business.currency ||
    saved.asOf !== dateOnly(business.asOf) ||
    saved.horizonEnd !== dateOnly(business.horizonEnd)
  )
    fail(409, 'INCOMPATIBLE_DECISION');
}
export function currentDecision(
  client: PrismaClient,
  businessId: string,
  id: string,
  expected: number,
) {
  return client.$transaction(
    async (tx) => {
      const row = await tx.decisionEvaluation.findUnique({
        where: { businessId_id: { businessId, id } },
      });
      if (!row) fail(404, 'DECISION_NOT_FOUND');
      const business = await expectVersion(tx, businessId, expected);
      const saved = savedDecision(row);
      if (saved.snapshotVersion !== expected) fail(409, 'STALE_DECISION');
      requireCompatibleDecision(saved, business);
      return saved;
    },
    { isolationLevel: 'RepeatableRead' },
  );
}
export function selectDecision(
  client: PrismaClient,
  businessId: string,
  decisionId: string,
  key: string,
  input: unknown,
  storage?: StorageGuard,
): Promise<SelectionResponse> {
  const request = selectionRequestSchema.parse(input);
  idempotencyKeySchema.parse(key);
  const hash = selectionHash(decisionId, request);
  return withBusinessLock(client, businessId, async (tx) => {
    const prior = await tx.decisionSelection.findUnique({
      where: {
        businessId_operation_idempotencyKey: {
          businessId,
          operation: 'SELECT_DECISION',
          idempotencyKey: key,
        },
      },
    });
    if (prior) {
      if (prior.requestHash !== hash) fail(409, 'IDEMPOTENCY_CONFLICT');
      return selectionResponse(prior);
    }
    const row = await tx.decisionEvaluation.findUnique({
      where: { businessId_id: { businessId, id: decisionId } },
      include: { selection: true },
    });
    if (!row) fail(404, 'DECISION_NOT_FOUND');
    const saved = savedDecision(row);
    const plan = saved.results.plans?.find((p) => p.id === request.planId);
    if (!plan) fail(422, 'PLAN_NOT_FOUND');
    if (row.selection) fail(409, 'DECISION_ALREADY_SELECTED');
    const business = await expectVersion(tx, businessId, request.expectedSnapshotVersion);
    if (saved.snapshotVersion !== request.expectedSnapshotVersion) fail(409, 'STALE_DECISION');
    requireCompatibleDecision(saved, business);
    if (plan.id !== planId(plan.transfers)) fail(422, 'INVALID_STORED_PLAN');
    const snapshot = await snapshotInTransaction(tx, businessId);
    const evaluation = evaluateTransfers(snapshot, { transfers: plan.transfers });
    if (
      !evaluation.valid ||
      evaluation.selectionEligibility === 'BLOCKED' ||
      evaluation.movement !== 'ALLOWED' ||
      evaluation.funding === 'NEW_OR_WORSENED_GAPS'
    )
      fail(422, 'PLAN_UNSELECTABLE');
    if (
      evaluation.selectionEligibility === 'REQUIRES_GAP_ACKNOWLEDGEMENT' &&
      !request.acknowledgements.residualPortfolioGaps
    )
      fail(422, 'RESIDUAL_GAPS_ACKNOWLEDGEMENT_REQUIRED');
    await storage?.(tx, businessId, 'selection');
    const selected = await tx.decisionSelection.create({
      data: {
        businessId,
        id: randomUUID(),
        decisionId,
        operation: 'SELECT_DECISION',
        idempotencyKey: key,
        requestHash: hash,
        planId: plan.id,
        acknowledgements: request.acknowledgements,
      },
    });
    return selectionResponse(selected);
  });
}
export function decisionHistory(
  client: PrismaClient,
  businessId: string,
  query: HistoryQuery,
): Promise<HistoryResponse<DecisionDetail>> {
  return client.$transaction(
    async (tx) => {
      const business = await tx.business.findUnique({ where: { id: businessId } });
      if (!business) fail(404, 'BUSINESS_NOT_FOUND');
      const rows = await tx.decisionEvaluation.findMany({
        where: { businessId, ...pageWhere(query) },
        orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }],
        take: query.limit + 1,
        include: { selection: true },
      });
      return pageResult(rows, query.limit, (row) => ({
        decision: savedDecision(row),
        selection: row.selection ? selectionResponse(row.selection) : null,
        current: {
          snapshotVersion: safeInteger(business.snapshotVersion),
          stale: row.snapshotVersion !== business.snapshotVersion,
        },
      }));
    },
    { isolationLevel: 'RepeatableRead' },
  );
}
export function decisionDetail(
  client: PrismaClient,
  businessId: string,
  id: string,
): Promise<DecisionDetail> {
  return client.$transaction(
    async (tx) => {
      const business = await tx.business.findUnique({ where: { id: businessId } });
      if (!business) fail(404, 'BUSINESS_NOT_FOUND');
      const row = await tx.decisionEvaluation.findUnique({
        where: { businessId_id: { businessId, id } },
        include: { selection: true },
      });
      if (!row) fail(404, 'DECISION_NOT_FOUND');
      return {
        decision: savedDecision(row),
        selection: row.selection ? selectionResponse(row.selection) : null,
        current: {
          snapshotVersion: safeInteger(business.snapshotVersion),
          stale: row.snapshotVersion !== business.snapshotVersion,
        },
      };
    },
    { isolationLevel: 'RepeatableRead' },
  );
}
