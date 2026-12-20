import { expect, test } from 'vitest';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServices } from '../src/application/services.js';
import { seedSyntheticDatabase } from '../src/persistence/seed.js';
import { storageGuard } from '../src/operations/guards.js';
import { createTestDatabaseSchema } from './database.helpers.js';

test('production high-water refusal keeps pending review and authoritative history available', async () => {
  const db = await createTestDatabaseSchema();
  const scratch = await mkdtemp(join(tmpdir(), 'fg-storage-'));
  try {
    await seedSyntheticDatabase(db.client);
    const file = join(scratch, 'admission.json');
    const now = 987654321;
    const services = createServices(
      db.client,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      true,
      undefined,
      storageGuard(file, () => now),
    );
    const save = {
      expectedSnapshotVersion: 1,
      sourceType: 'MANUAL_NOTE',
      sourceReference: 'Offline storage guard',
      originalText: 'Synthetic evidence to dismiss',
      observedAt: '2026-11-26T12:00:00Z',
      observation: {
        candidateObligationId: null,
        comparedRevisionId: null,
        amountCents: null,
        amountMeaning: 'UNKNOWN',
        currency: null,
        dueDate: null,
        excerpt: null,
        ambiguities: [],
      },
    };
    const evaluation = { transfers: [], alternativeDestinationAccountId: 'B' };
    await expect(services.evaluate(evaluation)).rejects.toMatchObject({
      code: 'WRITE_CAPACITY_UNAVAILABLE',
    });
    await writeFile(file, JSON.stringify({ at: now - 180001, allow: true }));
    await expect(services.evaluate(evaluation)).rejects.toMatchObject({
      code: 'WRITE_CAPACITY_UNAVAILABLE',
    });
    await writeFile(file, JSON.stringify({ at: now, allow: true }));
    const evidence = await services.submit(save);
    await writeFile(file, JSON.stringify({ at: now, allow: false }));
    await expect(services.submit({ ...save, expectedSnapshotVersion: 2 })).rejects.toMatchObject({
      code: 'WRITE_CAPACITY_UNAVAILABLE',
    });
    await expect(services.evaluate(evaluation)).rejects.toMatchObject({
      code: 'WRITE_CAPACITY_UNAVAILABLE',
    });
    await expect(
      services.review(evidence.evidence.id, {
        expectedSnapshotVersion: 2,
        expectedRevisionId: null,
        action: 'DISMISS',
        reason: 'Protect existing review',
      }),
    ).resolves.toMatchObject({ snapshotVersion: 3, evidence: { status: 'DISMISSED' } });
    expect(await db.client.evidence.count()).toBe(1);
    expect((await services.portfolio()).snapshot.version).toBe(3);

    await writeFile(file, JSON.stringify({ at: now, allow: true }));
    await services.evaluate(evaluation);
    const prior = await db.client.decisionEvaluation.findFirstOrThrow();
    const { inputs, results, ...fields } = prior;
    await db.client.decisionEvaluation.createMany({
      data: Array.from({ length: 198 }, (_, i) => ({
        ...fields,
        id: 'stored-' + i,
        inputs: inputs as object,
        results: results as object,
      })),
    });
    const last = await Promise.allSettled([
      services.evaluate(evaluation),
      services.evaluate(evaluation),
    ]);
    expect(last.filter((value) => value.status === 'fulfilled')).toHaveLength(1);
    expect(last.find((value) => value.status === 'rejected')).toMatchObject({
      reason: { code: 'WRITE_LIMIT_REACHED' },
    });
    expect(await db.client.decisionEvaluation.count()).toBe(200);
  } finally {
    await db.cleanup();
    await rm(scratch, { force: true, recursive: true });
  }
}, 30_000);
