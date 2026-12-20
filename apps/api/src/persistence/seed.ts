import { readFile } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { evaluateSnapshot } from '@funding-guard/domain';
import type { PrismaClient } from '../generated/prisma/client.js';
import { databaseDate, PersistenceDataError } from './conversions.js';
import { snapshotInTransaction } from './snapshot.js';

export async function mainFixture() {
  const parsed: unknown = JSON.parse(
    await readFile(new URL('../../../../fixtures/portfolios/main.json', import.meta.url), 'utf8'),
  );
  const result = evaluateSnapshot(parsed);
  if (!result.valid) throw new PersistenceDataError('INVALID_SNAPSHOT');
  return result.snapshot;
}

/** Bootstrap only: empty schema, or exact unchanged seed. Never resets/overwrites business data. */
export async function seedSyntheticDatabase(
  client: PrismaClient,
): Promise<'CREATED' | 'UNCHANGED'> {
  const fixture = await mainFixture();
  return client.$transaction(
    async (tx) => {
      // Serialize bootstraps before the business row exists; not a financial writer protocol.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(70331201)`;
      const businesses = await tx.business.findMany();
      if (businesses.length) {
        if (businesses.length !== 1 || businesses[0]?.id !== fixture.businessId)
          throw new PersistenceDataError('SEED_CONFLICT');
        const existing = await snapshotInTransaction(tx, fixture.businessId);
        const historyCount = await tx.obligationRevision.count();
        const policyCount = await tx.fundingPolicy.count();
        const decisionCount = await tx.decisionEvaluation.count();
        if (
          !isDeepStrictEqual(existing, fixture) ||
          historyCount !== fixture.obligations.length ||
          policyCount !== 1 ||
          decisionCount !== 0
        )
          throw new PersistenceDataError('SEED_CONFLICT');
        return 'UNCHANGED';
      }
      const businessId = fixture.businessId;
      await tx.business.create({
        data: {
          id: businessId,
          currency: fixture.currency,
          snapshotVersion: BigInt(fixture.version),
          asOf: databaseDate(fixture.asOf),
          horizonEnd: databaseDate(fixture.horizonEnd),
          currentPolicyVersion: BigInt(fixture.policy.version),
        },
      });
      await tx.project.createMany({ data: fixture.projects.map((project) => ({ ...project })) });
      await tx.account.createMany({
        data: fixture.accounts.map((account) => ({
          ...account,
          settledBalanceCents: BigInt(account.settledBalanceCents),
          asOf: databaseDate(account.asOf),
        })),
      });
      for (const obligation of fixture.obligations) {
        const revisionId = `${obligation.id}-revision-1`;
        await tx.obligation.create({
          data: {
            id: obligation.id,
            businessId,
            projectId: obligation.projectId,
            fundingAccountId: obligation.fundingAccountId,
            currency: obligation.currency,
            status: obligation.status,
            currentRevisionId: revisionId,
          },
        });
        await tx.obligationRevision.create({
          data: {
            id: revisionId,
            businessId,
            obligationId: obligation.id,
            version: 1n,
            outstandingAmountCents: BigInt(obligation.outstandingAmountCents),
            dueDate: obligation.dueDate === null ? null : databaseDate(obligation.dueDate),
            mandatory: obligation.mandatory,
            sourceReference: 'fixtures/portfolios/main.json',
            verifiedAt: databaseDate(fixture.asOf),
          },
        });
      }
      await tx.milestone.createMany({
        data: fixture.milestones.map((milestone) => ({
          ...milestone,
          targetDate: milestone.targetDate === null ? null : databaseDate(milestone.targetDate),
        })),
      });
      await tx.expectedReceipt.createMany({
        data: fixture.expectedReceipts.map((receipt) => ({
          ...receipt,
          amountCents: BigInt(receipt.amountCents),
          expectedDate: receipt.expectedDate === null ? null : databaseDate(receipt.expectedDate),
        })),
      });
      await tx.dependency.createMany({
        data: fixture.dependencies.map((edge) => ({
          id: edge.id,
          businessId,
          relationship: edge.relationship,
          fromNodeType: edge.fromNodeType,
          toNodeType: edge.toNodeType,
          fromObligationId: edge.fromNodeType === 'OBLIGATION' ? edge.fromNodeId : null,
          fromMilestoneId: edge.fromNodeType === 'MILESTONE' ? edge.fromNodeId : null,
          toMilestoneId: edge.toNodeType === 'MILESTONE' ? edge.toNodeId : null,
          toReceiptId: edge.toNodeType === 'RECEIPT' ? edge.toNodeId : null,
        })),
      });
      await tx.fundingPolicy.create({
        data: {
          businessId,
          version: BigInt(fixture.policy.version),
          currency: fixture.policy.currency,
        },
      });
      await tx.accountReserve.createMany({
        data: fixture.policy.reserves.map((reserve) => ({
          ...reserve,
          businessId,
          policyVersion: BigInt(fixture.policy.version),
          hardReserveCents: BigInt(reserve.hardReserveCents),
          softReserveCents: BigInt(reserve.softReserveCents),
        })),
      });
      await tx.transferPermission.createMany({
        data: fixture.policy.transferPermissions.map((permission) => ({
          ...permission,
          businessId,
          policyVersion: BigInt(fixture.policy.version),
        })),
      });
      // The authoritative fixture has no evidence. Refuse future drift rather than invent provenance.
      if (fixture.evidence.length) throw new PersistenceDataError('SEED_CONFLICT');
      const seeded = await snapshotInTransaction(tx, businessId);
      if (!isDeepStrictEqual(seeded, fixture)) throw new PersistenceDataError('SEED_CONFLICT');
      return 'CREATED';
    },
    { timeout: 15_000 },
  );
}
