import type { StorageGuard } from '../operations/guards.js';
import { extractionRequestSchema } from '@funding-guard/contracts';
import type { Prisma, PrismaClient } from '../generated/prisma/client.js';
import { extract } from './extraction-provider.js';
import type { ExtractionProvider } from './extraction-provider.js';
import { persistPending } from './evidence.js';
import { expectVersion, withBusinessLock } from './transaction.js';
import { ApplicationError, fail } from './errors.js';

function references(tx: Prisma.TransactionClient, businessId: string) {
  return tx.obligation.findMany({
    where: { businessId, status: 'OPEN' },
    orderBy: { id: 'asc' },
    take: 21,
    select: { id: true, projectId: true, currentRevisionId: true },
  });
}
// Also hold the inference slot if a broken adapter ignores abort and keeps running.
export const createExtractionActivity = (providerDeadline = 25_000) => ({
  requestActive: false,
  inferenceActive: false,
  providerDeadline,
});
const localActivity = createExtractionActivity();

export async function submitExtraction(
  client: PrismaClient,
  businessId: string,
  input: unknown,
  provider?: ExtractionProvider,
  now: () => number = Date.now,
  activity = localActivity,
  storage?: StorageGuard,
) {
  const request = extractionRequestSchema.parse(input);
  if (!provider) fail(422, 'EXTRACTION_DISABLED');
  if (provider.origin !== request.expectedProvider) fail(409, 'EXTRACTION_MODE_CHANGED');
  if (activity.requestActive || activity.inferenceActive) fail(429, 'EXTRACTION_BUSY');
  activity.requestActive = true;
  const providerDeadline = provider.hostedDeadlineMs ?? activity.providerDeadline;
  const deadline = now() + (provider.hostedDeadlineMs ? providerDeadline + 15_000 : 60_000);
  const checkTime = () => {
    if (now() >= deadline) fail(503, 'EXTRACTION_DEADLINE');
  };
  try {
    const bills = await client.$transaction(
      async (tx) => {
        await expectVersion(tx, businessId, request.expectedSnapshotVersion);
        await storage?.(tx, businessId, 'evidence');
        return references(tx, businessId);
      },
      { isolationLevel: 'RepeatableRead', timeout: 10_000, maxWait: 5_000 },
    );
    checkTime();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), providerDeadline);
    const bounded: ExtractionProvider = {
      ...provider,
      origin: provider.origin,
      async infer(input) {
        activity.inferenceActive = true;
        const response = Promise.resolve()
          .then(() => provider.infer(input))
          .finally(() => {
            activity.inferenceActive = false;
          });
        return Promise.race([
          response,
          new Promise<never>((_, reject) =>
            input.signal.addEventListener(
              'abort',
              () =>
                reject(
                  provider.excerpts
                    ? new ApplicationError(503, 'AI_OUTCOME_UNKNOWN')
                    : new Error('Deadline'),
                ),
              {
                once: true,
              },
            ),
          ),
        ]);
      },
    };
    const result = await extract(bounded, request, bills, controller.signal).finally(() =>
      clearTimeout(timer),
    );
    return await withBusinessLock(client, businessId, async (tx) => {
      checkTime();
      await expectVersion(tx, businessId, request.expectedSnapshotVersion);
      const current = await references(tx, businessId);
      if (
        current.length !== bills.length ||
        current.some(
          (b, i) =>
            b.id !== bills[i]?.id ||
            b.projectId !== bills[i]?.projectId ||
            b.currentRevisionId !== bills[i]?.currentRevisionId,
        )
      )
        fail(409, 'STALE_REVISION');
      await storage?.(tx, businessId, 'evidence');
      const saved = await persistPending(
        tx,
        businessId,
        { ...request, observation: result.observation },
        result.provenance,
      );
      checkTime();
      return saved;
    });
  } finally {
    activity.requestActive = false;
  }
}
