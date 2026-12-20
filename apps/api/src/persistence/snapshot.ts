import { evaluateSnapshot } from '@funding-guard/domain';
import type { FinancialSnapshot } from '@funding-guard/domain';
import type { Prisma, PrismaClient } from '../generated/prisma/client.js';
import { dateOnly, PersistenceDataError, safeInteger } from './conversions.js';

/** Internal mapper: caller owns the coherent transaction. Used by isolated seeding too. */
export async function snapshotInTransaction(
  tx: Prisma.TransactionClient,
  businessId: string,
): Promise<FinancialSnapshot> {
  const business = await tx.business.findUnique({ where: { id: businessId } });
  if (!business) throw new PersistenceDataError('BUSINESS_NOT_FOUND');
  const where = { businessId };
  const projects = await tx.project.findMany({ where });
  const accounts = await tx.account.findMany({ where });
  const obligations = await tx.obligation.findMany({ where, include: { currentRevision: true } });
  const milestones = await tx.milestone.findMany({ where });
  const receipts = await tx.expectedReceipt.findMany({ where });
  const dependencies = await tx.dependency.findMany({ where });
  const evidence = await tx.evidence.findMany({
    where,
    select: { id: true, businessId: true, matchedObligationId: true, status: true, material: true },
  });
  const policy = await tx.fundingPolicy.findUnique({
    where: { businessId_version: { businessId, version: business.currentPolicyVersion } },
    include: { reserves: true, permissions: true },
  });
  if (!policy) throw new PersistenceDataError('INVALID_SNAPSHOT');
  const result = evaluateSnapshot({
    businessId,
    currency: business.currency,
    version: safeInteger(business.snapshotVersion),
    asOf: dateOnly(business.asOf),
    horizonEnd: dateOnly(business.horizonEnd),
    projects: projects.map(({ id, businessId }) => ({ id, businessId })),
    accounts: accounts.map((account) => ({
      ...account,
      settledBalanceCents: safeInteger(account.settledBalanceCents),
      asOf: dateOnly(account.asOf),
    })),
    obligations: obligations.map((obligation) => {
      const revision = obligation.currentRevision;
      if (
        !revision ||
        revision.businessId !== businessId ||
        revision.obligationId !== obligation.id
      )
        throw new PersistenceDataError('INVALID_SNAPSHOT');
      return {
        id: obligation.id,
        businessId,
        projectId: obligation.projectId,
        fundingAccountId: obligation.fundingAccountId,
        currency: obligation.currency,
        status: obligation.status,
        outstandingAmountCents: safeInteger(revision.outstandingAmountCents),
        dueDate: revision.dueDate === null ? null : dateOnly(revision.dueDate),
        mandatory: revision.mandatory,
      };
    }),
    milestones: milestones.map((milestone) => ({
      ...milestone,
      targetDate: milestone.targetDate === null ? null : dateOnly(milestone.targetDate),
    })),
    expectedReceipts: receipts.map((receipt) => ({
      ...receipt,
      amountCents: safeInteger(receipt.amountCents),
      expectedDate: receipt.expectedDate === null ? null : dateOnly(receipt.expectedDate),
    })),
    dependencies: dependencies.map((edge) => ({
      id: edge.id,
      businessId,
      relationship: edge.relationship,
      fromNodeType: edge.fromNodeType,
      toNodeType: edge.toNodeType,
      fromNodeId: edge.fromNodeType === 'OBLIGATION' ? edge.fromObligationId : edge.fromMilestoneId,
      toNodeId: edge.toNodeType === 'MILESTONE' ? edge.toMilestoneId : edge.toReceiptId,
    })),
    evidence: evidence.map((item) => ({
      id: item.id,
      businessId,
      matchedObligationId: item.matchedObligationId,
      status: item.status,
      material: item.material,
    })),
    policy: {
      businessId,
      currency: policy.currency,
      version: safeInteger(policy.version),
      reserves: policy.reserves.map((reserve) => ({
        accountId: reserve.accountId,
        hardReserveCents: safeInteger(reserve.hardReserveCents),
        softReserveCents: safeInteger(reserve.softReserveCents),
      })),
      transferPermissions: policy.permissions.map((permission) => ({
        sourceAccountId: permission.sourceAccountId,
        destinationAccountId: permission.destinationAccountId,
        allowed: permission.allowed,
      })),
    },
  });
  if (!result.valid) throw new PersistenceDataError('INVALID_SNAPSHOT');
  return result.snapshot;
}

/** The version and every component come from one read-only Repeatable Read snapshot. */
export function readFinancialState(
  client: PrismaClient,
  businessId: string,
): Promise<{
  snapshot: FinancialSnapshot;
  obligationRevisions: { obligationId: string; currentRevisionId: string }[];
}> {
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(businessId) || businessId.trim() !== businessId)
    throw new PersistenceDataError('INVALID_SNAPSHOT');
  return client.$transaction(
    async (tx) => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      const snapshot = await snapshotInTransaction(tx, businessId);
      const rows = await tx.obligation.findMany({
        where: { businessId },
        select: { id: true, currentRevisionId: true },
        orderBy: { id: 'asc' },
      });
      return {
        snapshot,
        obligationRevisions: rows.map((row) => ({
          obligationId: row.id,
          currentRevisionId: row.currentRevisionId,
        })),
      };
    },
    { isolationLevel: 'RepeatableRead', timeout: 15_000 },
  );
}

export async function readFinancialSnapshot(
  client: PrismaClient,
  businessId: string,
): Promise<FinancialSnapshot> {
  return (await readFinancialState(client, businessId)).snapshot;
}
