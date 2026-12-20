import type { StorageGuard } from '../operations/guards.js';
import { randomUUID } from 'node:crypto';
import { evaluateSnapshot } from '@funding-guard/domain';
import {
  evidenceRequestSchema,
  reviewRequestSchema,
  observationSchema,
  extractionProvenanceSchema,
} from '@funding-guard/contracts';
import type {
  EvidenceResponse,
  EvidenceRequest,
  ExtractionProvenance,
  EvidenceMutationResponse,
  HistoryQuery,
  HistoryResponse,
} from '@funding-guard/contracts';
import type { Prisma, PrismaClient, Evidence } from '../generated/prisma/client.js';
import { databaseDate, safeInteger } from '../persistence/conversions.js';
import { snapshotInTransaction } from '../persistence/snapshot.js';
import { withBusinessLock, expectVersion, advanceVersion } from './transaction.js';
import { fail } from './errors.js';
import { pageWhere, pageResult } from './history.js';

export function evidenceResponse(
  row: Evidence & { revisions: { id: string }[] },
): EvidenceResponse {
  const metadata = row.extractionMetadata;
  const ai =
    metadata &&
    typeof metadata === 'object' &&
    'origin' in metadata &&
    (metadata.origin === 'MOCK' || metadata.origin === 'BEDROCK');
  return {
    ...(ai
      ? {
          extraction: extractionProvenanceSchema.parse({
            metadata,
            rawOutput:
              typeof row.originalAiOutput === 'string' ? JSON.parse(row.originalAiOutput) : null,
          }),
        }
      : {}),
    id: row.id,
    sourceType: row.sourceType,
    sourceReference: row.sourceReference,
    originalText: row.originalText,
    observedAt: row.observedAt.toISOString(),
    recordedAt: row.recordedAt.toISOString(),
    observation: observationSchema.parse(row.extractedFields),
    status: row.status,
    material: row.material,
    matchedObligationId: row.matchedObligationId,
    comparedRevisionId: row.comparedRevisionId,
    humanCorrections:
      row.humanCorrections === null ? null : reviewRequestSchema.parse(row.humanCorrections),
    reviewReason: row.reviewReason,
    reviewedAt: row.reviewedAt?.toISOString() ?? null,
    resultingRevisionId: row.revisions[0]?.id ?? null,
  };
}
const includeRevisions = { revisions: { select: { id: true } } } as const;
export function submitEvidence(
  client: PrismaClient,
  businessId: string,
  input: unknown,
  storage?: StorageGuard,
): Promise<EvidenceMutationResponse> {
  const request = evidenceRequestSchema.parse(input);
  return withBusinessLock(client, businessId, async (tx) => {
    await expectVersion(tx, businessId, request.expectedSnapshotVersion);
    await storage?.(tx, businessId, 'evidence');
    return persistPending(tx, businessId, request);
  });
}

// The caller holds the business lock and has checked the requested snapshot version.
export async function persistPending(
  tx: Prisma.TransactionClient,
  businessId: string,
  request: EvidenceRequest,
  extraction?: ExtractionProvenance,
): Promise<EvidenceMutationResponse> {
  const observation = request.observation;
  const obligation =
    observation.candidateObligationId === null
      ? null
      : await tx.obligation.findUnique({
          where: { businessId_id: { businessId, id: observation.candidateObligationId } },
          include: { currentRevision: true },
        });
  if (observation.candidateObligationId !== null && !obligation) fail(404, 'OBLIGATION_NOT_FOUND');
  if (
    (!obligation && observation.comparedRevisionId !== null) ||
    (obligation && observation.comparedRevisionId !== obligation.currentRevisionId)
  )
    fail(409, 'STALE_REVISION');
  const row = await tx.evidence.create({
    data: {
      businessId,
      id: randomUUID(),
      matchedObligationId: obligation?.id ?? null,
      comparedRevisionId: obligation?.currentRevisionId ?? null,
      status: 'PENDING_REVIEW',
      // Matching fields or an exact excerpt cannot establish semantic correctness.
      // Every submitted observation blocks selection until a human resolves it.
      material: true,
      sourceType: request.sourceType,
      sourceReference: request.sourceReference,
      originalText: request.originalText,
      observedAt: new Date(request.observedAt),
      extractedFields: observation,
      extractionMetadata: extraction?.metadata ?? { origin: 'MANUAL', schemaVersion: 1 },
      // JSON string encoding also preserves malformed provider text containing NUL or lone surrogates.
      ...(extraction?.rawOutput != null
        ? { originalAiOutput: JSON.stringify(extraction.rawOutput) }
        : {}),
    },
    include: includeRevisions,
  });
  const snapshotVersion = await advanceVersion(tx, businessId);
  await snapshotInTransaction(tx, businessId);
  return { evidence: evidenceResponse(row), snapshotVersion };
}
export function reviewEvidence(
  client: PrismaClient,
  businessId: string,
  id: string,
  input: unknown,
): Promise<EvidenceMutationResponse> {
  const request = reviewRequestSchema.parse(input);
  return withBusinessLock(client, businessId, async (tx) => {
    await expectVersion(tx, businessId, request.expectedSnapshotVersion);
    const evidence = await tx.evidence.findUnique({ where: { businessId_id: { businessId, id } } });
    if (!evidence) fail(404, 'EVIDENCE_NOT_FOUND');
    if (evidence.status !== 'PENDING_REVIEW') fail(422, 'EVIDENCE_ALREADY_REVIEWED');
    const targetId =
      request.action === 'CONFIRM' ? request.correction.obligationId : evidence.matchedObligationId;
    const obligation =
      targetId === null
        ? null
        : await tx.obligation.findUnique({
            where: { businessId_id: { businessId, id: targetId } },
            include: { currentRevision: true },
          });
    if (targetId && !obligation) fail(404, 'OBLIGATION_NOT_FOUND');
    if ((obligation?.currentRevisionId ?? null) !== request.expectedRevisionId)
      fail(409, 'STALE_REVISION');
    let matchedObligationId = evidence.matchedObligationId;
    let comparedRevisionId = evidence.comparedRevisionId;
    const reviewedAt = new Date();
    if (request.action === 'CONFIRM') {
      if (!obligation || obligation.status !== 'OPEN') fail(422, 'INVALID_REVIEW_TARGET');
      if (evidence.matchedObligationId !== null && evidence.matchedObligationId !== obligation.id)
        fail(422, 'INVALID_REVIEW_TARGET');
      if (
        evidence.comparedRevisionId !== null &&
        evidence.comparedRevisionId !== obligation.currentRevisionId
      )
        fail(409, 'STALE_REVISION');
      // First establish that persisted state is valid. Corruption remains an internal
      // error; only an invalid hypothetical correction is attributable to this request.
      const snapshot = await snapshotInTransaction(tx, businessId);
      const corrected = evaluateSnapshot({
        ...snapshot,
        obligations: snapshot.obligations.map((item) =>
          item.id === obligation.id
            ? {
                ...item,
                outstandingAmountCents: request.correction.outstandingAmountCents,
                dueDate: request.correction.dueDate,
                mandatory: request.correction.mandatory ?? item.mandatory,
              }
            : item,
        ),
      });
      if (!corrected.valid) fail(422, 'INVALID_FINANCIAL_CORRECTION');
      matchedObligationId = obligation.id;
      comparedRevisionId = obligation.currentRevisionId;
      const version = safeInteger(obligation.currentRevision.version + 1n);
      const revision = await tx.obligationRevision.create({
        data: {
          businessId,
          obligationId: obligation.id,
          id: randomUUID(),
          version: BigInt(version),
          outstandingAmountCents: BigInt(request.correction.outstandingAmountCents),
          dueDate: databaseDate(request.correction.dueDate),
          mandatory: request.correction.mandatory ?? obligation.currentRevision.mandatory,
          sourceReference: evidence.sourceReference,
          evidenceId: evidence.id,
          verifiedAt: reviewedAt,
        },
      });
      await tx.obligation.update({
        where: { businessId_id: { businessId, id: obligation.id } },
        data: { currentRevisionId: revision.id },
      });
    }
    const row = await tx.evidence.update({
      where: { businessId_id: { businessId, id } },
      data: {
        status: request.action === 'CONFIRM' ? 'CONFIRMED' : 'DISMISSED',
        matchedObligationId,
        comparedRevisionId,
        humanCorrections: request as Prisma.InputJsonValue,
        reviewReason: request.reason,
        reviewedAt,
      },
      include: includeRevisions,
    });
    const snapshotVersion = await advanceVersion(tx, businessId);
    await snapshotInTransaction(tx, businessId); // Any invalid aggregate rolls back revision, pointer and review.
    return { evidence: evidenceResponse(row), snapshotVersion };
  });
}
export async function evidenceHistory(
  client: PrismaClient,
  businessId: string,
  query: HistoryQuery,
): Promise<HistoryResponse<EvidenceResponse>> {
  const rows = await client.evidence.findMany({
    where: { businessId, ...pageWhere(query) },
    orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }],
    take: query.limit + 1,
    include: includeRevisions,
  });
  return pageResult(rows, query.limit, evidenceResponse);
}
