import type { Prisma, PrismaClient } from '../generated/prisma/client.js';
import { fail, databaseCode } from './errors.js';
import { safeInteger } from '../persistence/conversions.js';

export async function retryTransaction<T>(run: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await run();
    } catch (error) {
      if (!['40001', '40P01', 'P2034'].includes(databaseCode(error) ?? '')) throw error;
      if (attempt === 2) fail(503, 'TRANSACTION_RETRY_EXHAUSTED');
    }
  }
}
export function withBusinessLock<T>(
  client: PrismaClient,
  businessId: string,
  action: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return retryTransaction(() =>
    client.$transaction(
      async (tx) => {
        // SQL identifiers are fixed; business ID is a bound parameter.
        const rows = await tx.$queryRaw<
          { id: string }[]
        >`SELECT id FROM "Business" WHERE id = ${businessId} FOR UPDATE`;
        if (!rows.length) fail(404, 'BUSINESS_NOT_FOUND');
        return action(tx);
      },
      { isolationLevel: 'ReadCommitted', timeout: 15_000, maxWait: 5_000 },
    ),
  );
}
export async function expectVersion(
  tx: Prisma.TransactionClient,
  businessId: string,
  expected: number,
) {
  const business = await tx.business.findUniqueOrThrow({ where: { id: businessId } });
  if (safeInteger(business.snapshotVersion) !== expected) fail(409, 'STALE_SNAPSHOT');
  return business;
}
export async function advanceVersion(
  tx: Prisma.TransactionClient,
  businessId: string,
): Promise<number> {
  const business = await tx.business.update({
    where: { id: businessId },
    data: { snapshotVersion: { increment: 1 } },
  });
  return safeInteger(business.snapshotVersion); // Overflow aborts the entire transaction.
}
