import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Server } from 'node:http';
import { createTestDatabaseSchema } from './database.helpers.js';
import { seedSyntheticDatabase } from '../src/persistence/seed.js';
import { createServices } from '../src/application/services.js';
import { createApp } from '../src/http/app.js';
import { submitExtraction } from '../src/application/extraction.js';
import type { SavedDecision } from '@funding-guard/contracts';
import { fixtureProvider } from '../src/application/extraction-provider.js';
import type { ExtractionProvider } from '../src/application/extraction-provider.js';
import { corpus, mock, request } from './extraction.corpus.js';
import type { EvidenceMutationResponse } from '@funding-guard/contracts';
let db: Awaited<ReturnType<typeof createTestDatabaseSchema>>, server: Server, base: string;
let provider: ExtractionProvider;
const proposal = {
  transfers: [{ sourceAccountId: 'A', destinationAccountId: 'B', amountCents: 400000 }],
  alternativeDestinationAccountId: 'B',
};
beforeEach(async () => {
  db = await createTestDatabaseSchema();
  await seedSyntheticDatabase(db.client);
  provider = fixtureProvider;
  const services = createServices(db.client, undefined, {
    get origin() {
      return provider.origin;
    },
    infer: (input) => provider.infer(input),
  });
  services.extract = (input) => submitExtraction(db.client, 'business-demo', input, provider);
  server = createApp(services).listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No listener');
  base = 'http://127.0.0.1:' + address.port;
});
afterEach(async () => {
  if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  await db?.cleanup();
});
function post(route: string, body: unknown) {
  return fetch(base + route, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'synthetic-selection' },
    body: JSON.stringify(body),
  });
}
test.each(corpus)(
  'HTTP/PG preserves source and prevents state mutation and selection: $name',
  async (c) => {
    provider = mock(c.raw);
    const svc = createServices(db.client);
    const before = await svc.portfolio();
    const res = await post('/api/evidence/extract', { ...request, originalText: c.text });
    expect(res.status).toBe(201);
    const { evidence: e, snapshotVersion } = (await res.json()) as EvidenceMutationResponse;
    expect(e).toMatchObject({
      status: 'PENDING_REVIEW',
      material: true,
      humanCorrections: null,
      resultingRevisionId: null,
      originalText: c.text,
      extraction: {
        rawOutput: typeof c.raw === 'string' ? c.raw : null,
        metadata: { origin: 'MOCK', outcome: c.outcome },
      },
    });
    const current = await svc.portfolio();
    expect(current.obligationRevisions).toEqual(before.obligationRevisions);
    expect(current.snapshot.obligations).toEqual(before.snapshot.obligations);
    expect(current.snapshot.accounts).toEqual(before.snapshot.accounts);
    expect(current.snapshot.policy).toEqual(before.snapshot.policy);
    expect(await db.client.obligationRevision.count()).toBe(3);
    const d = await svc.evaluate(proposal);
    const selected = await post('/api/decisions/' + d.id + '/select', {
      expectedSnapshotVersion: snapshotVersion,
      planId: d.results.plans[0]!.id,
      acknowledgements: { residualPortfolioGaps: false },
    });
    expect(selected.status).toBe(422);
    expect(await selected.json()).toMatchObject({ error: { code: 'PLAN_UNSELECTABLE' } });
    expect(await db.client.decisionSelection.count()).toBe(0);
    if (c.name === 'duplicate observations')
      expect(e.extraction?.metadata.validated?.candidates).toHaveLength(2);
  },
);
test('HTTP Kitchen revision, explicit verification, receipt risk and safe alternative', async () => {
  const service = createServices(db.client);
  const before = await service.portfolio();
  const res = await post('/api/evidence/extract', request);
  expect(res.status).toBe(201);
  const { evidence: e, snapshotVersion } = (await res.json()) as EvidenceMutationResponse;
  expect(e.observation.amountCents).toBe(1000000);
  expect(
    (await service.portfolio()).snapshot.obligations.find((o) => o.id === 'bill-a')
      ?.outstandingAmountCents,
  ).toBe(800000);
  const correction = {
    action: 'CONFIRM',
    reason: 'Human verified outstanding balance against the supplier.',
    expectedSnapshotVersion: snapshotVersion,
    expectedRevisionId: e.comparedRevisionId,
    correction: {
      obligationId: 'bill-a',
      currency: 'USD',
      amountMeaning: 'OUTSTANDING_BALANCE',
      outstandingAmountCents: 1000000,
      dueDate: '2026-12-01',
    },
  };
  const review = await post('/api/evidence/' + e.id + '/review', correction);
  expect(review.status).toBe(200);
  expect(await review.json()).toMatchObject({
    evidence: {
      status: 'CONFIRMED',
      humanCorrections: correction,
      extraction: e.extraction,
      resultingRevisionId: expect.any(String),
    },
  });
  expect(await db.client.obligationRevision.count()).toBe(4);
  const evaluation = await post('/api/decisions/evaluate', proposal);
  expect(evaluation.status).toBe(201);
  const d = (await evaluation.json()) as SavedDecision;
  expect(d.results.original).toMatchObject({
    postTransfer: { totalObligationShortfallCents: 200000 },
    exposureChanges: { newlyExposed: { totalAmountCents: 1500000 } },
  });
  expect(d.results.alternatives).toMatchObject({
    candidates: [
      expect.objectContaining({
        transfers: [
          { sourceAccountId: 'A', destinationAccountId: 'B', amountCents: 200000 },
          { sourceAccountId: 'C', destinationAccountId: 'B', amountCents: 200000 },
        ],
      }),
    ],
  });
  const plan = d.results.plans.find(
    (p) => p.roles.includes('ALTERNATIVE') && p.transfers.length === 2,
  );
  expect(plan?.transfers).toEqual([
    { sourceAccountId: 'A', destinationAccountId: 'B', amountCents: 200000 },
    { sourceAccountId: 'C', destinationAccountId: 'B', amountCents: 200000 },
  ]);
  const chosen = await post('/api/decisions/' + d.id + '/select', {
    planId: plan!.id,
    expectedSnapshotVersion: d.snapshotVersion,
    acknowledgements: { residualPortfolioGaps: false },
  });
  expect(chosen.status).toBe(200);
  expect(await chosen.json()).toMatchObject({ simulated: true, planId: plan!.id });
  expect(await db.client.decisionSelection.count()).toBe(1);
  const after = await service.portfolio();
  expect(after.snapshot.accounts).toEqual(before.snapshot.accounts);
  expect(after.snapshot.policy).toEqual(before.snapshot.policy);
});

function latch() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
test.each(['snapshot', 'revision'] as const)(
  'inference holds no transaction or lock and stale %s cannot persist',
  async (change) => {
    const entered = latch(),
      release = latch();
    const infer = vi.fn<ExtractionProvider['infer']>(async (input) => {
      entered.resolve();
      await release.promise;
      return fixtureProvider.infer(input);
    });
    provider = { origin: 'MOCK', infer };
    const pending = post('/api/evidence/extract', request);
    try {
      await entered.promise;
      const active = await db.sql.query(
        'SELECT count(*) FROM pg_stat_activity WHERE application_name=$1 AND xact_start IS NOT NULL',
        [db.schema],
      );
      expect(active.rows[0].count).toBe('0');
      expect((await post('/api/evidence/extract', request)).status).toBe(429);
      // An independent connection must obtain the business lock immediately.
      const conn = await db.sql.connect();
      try {
        await conn.query('BEGIN');
        await conn.query('SELECT id FROM "Business" FOR UPDATE NOWAIT');
        if (change === 'snapshot')
          await conn.query('UPDATE "Business" SET "snapshotVersion"="snapshotVersion"+1');
        else {
          // Deliberately bypass the version bump to exercise the independent revision comparison.
          await conn.query(`INSERT INTO "ObligationRevision" ("businessId","obligationId",id,version,"outstandingAmountCents","dueDate",mandatory,"sourceReference","verifiedAt")
        SELECT "businessId","obligationId",'other-revision',2,"outstandingAmountCents","dueDate",mandatory,'synthetic',now() FROM "ObligationRevision" WHERE "obligationId"='bill-a'`);
          await conn.query(
            `UPDATE "Obligation" SET "currentRevisionId"='other-revision' WHERE id='bill-a'`,
          );
        }
        await conn.query('COMMIT');
      } finally {
        await conn.query('ROLLBACK');
        conn.release();
      }
    } finally {
      release.resolve();
    }
    const response = await pending;
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      error: { code: change === 'snapshot' ? 'STALE_SNAPSHOT' : 'STALE_REVISION' },
    });
    expect(infer).toHaveBeenCalledTimes(1);
    expect(await db.client.evidence.count()).toBe(0);
  },
);
test('normal service disables extraction and still accepts manual evidence', async () => {
  const service = createServices(db.client);
  expect((await service.portfolio()).extractionMode).toBe('DISABLED');
  await expect(service.extract(request)).rejects.toMatchObject({
    status: 422,
    code: 'EXTRACTION_DISABLED',
  });
  expect(await db.client.evidence.count()).toBe(0);
  const { expectedProvider, ...manual } = request;
  expect(expectedProvider).toBe('MOCK');
  const result = await service.submit({
    ...manual,
    observation: {
      candidateObligationId: null,
      comparedRevisionId: null,
      amountCents: null,
      currency: null,
      amountMeaning: 'UNKNOWN',
      dueDate: null,
      excerpt: null,
      ambiguities: [],
    },
  });
  expect(result.evidence.status).toBe('PENDING_REVIEW');
  expect(result.evidence.extraction).toBeUndefined();
});

test('25-second deadline persists unknown evidence once and ignores a late provider result', async () => {
  // Accelerate only the application provider timer; PostgreSQL and HTTP retain real clocks.
  const realTimer = globalThis.setTimeout;
  const timer = vi
    .spyOn(globalThis, 'setTimeout')
    .mockImplementation(((callback: (...args: unknown[]) => void, ms: number, ...args: unknown[]) =>
      realTimer(callback, ms === 25_000 ? 5 : ms, ...args)) as typeof setTimeout);
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  const infer = vi.fn<ExtractionProvider['infer']>(async (input) => {
    await wait;
    expect(input.signal.aborted).toBe(true);
    return fixtureProvider.infer(input);
  });
  provider = { origin: 'MOCK', infer };
  try {
    const reply = await post('/api/evidence/extract', request);
    expect(reply.status).toBe(201);
    expect(await reply.json()).toMatchObject({
      evidence: {
        material: true,
        originalText: request.originalText,
        observation: { amountCents: null },
        extraction: { metadata: { outcome: 'TIMEOUT' } },
      },
    });
    expect(
      (await post('/api/evidence/extract', { ...request, expectedSnapshotVersion: 2 })).status,
    ).toBe(429);
  } finally {
    release();
    timer.mockRestore();
  }
  await infer.mock.results[0]?.value;
  expect(infer).toHaveBeenCalledTimes(1);
  const history = await createServices(db.client).evidence({ limit: 10 });
  expect(history.items).toHaveLength(1);
  expect(history.items[0]).toMatchObject({
    status: 'PENDING_REVIEW',
    extraction: { rawOutput: null, metadata: { outcome: 'TIMEOUT' } },
  });
  expect(await db.client.evidence.count()).toBe(1);
  expect(await db.client.obligationRevision.count()).toBe(3);
});

test.each([2, 3, 4])(
  'exact application deadline at clock read %i rolls back the entire operation',
  async (expiry) => {
    const infer = vi.fn(fixtureProvider.infer);
    let reads = 0;
    await expect(
      submitExtraction(db.client, 'business-demo', request, { origin: 'MOCK', infer }, () =>
        ++reads >= expiry ? 60000 : 0,
      ),
    ).rejects.toMatchObject({ status: 503, code: 'EXTRACTION_DEADLINE' });
    expect(infer).toHaveBeenCalledTimes(expiry === 2 ? 0 : 1);
    expect(reads).toBe(expiry);
    expect(await db.client.evidence.count()).toBe(0);
    expect(await db.client.obligationRevision.count()).toBe(3);
    expect((await createServices(db.client).portfolio()).snapshot.version).toBe(1);
  },
);

test.each(['mantle', 'local-bytes'] as const)(
  'mocked %s Converse response persists Bedrock identity and usage without verified mutation',
  async (method) => {
    const { bedrockProvider, profile } = await import('../src/application/bedrock.js');
    const { candidate, excerptOutput, liveKitchenRaw } = await import('./extraction.corpus.js');
    const raw = method === 'local-bytes' ? liveKitchenRaw : excerptOutput(candidate());
    const revisions = () => db.client.obligationRevision.findMany({ orderBy: { id: 'asc' } });
    const before = await revisions();
    provider = bedrockProvider(
      {
        count: async () => 32,
        converse: async () => ({
          $metadata: {},
          stopReason: 'end_turn',
          output: {
            message: { role: 'assistant', content: [{ text: raw }] },
          },
          usage: { inputTokens: 70, outputTokens: 60, totalTokens: 130 },
          metrics: { latencyMs: 10 },
        }),
      },
      () => () => {},
      method,
    );
    const response = await post('/api/evidence/extract', {
      ...request,
      expectedProvider: 'BEDROCK',
    });
    expect(response.status).toBe(201);
    const record = (await createServices(db.client).evidence({ limit: 1 })).items[0]!;
    expect(record).toMatchObject({
      status: 'PENDING_REVIEW',
      material: true,
      humanCorrections: null,
      extraction: {
        rawOutput: raw,
        metadata: {
          schemaVersion: 'observation-excerpts-v2',
          validated: { candidates: [candidate()] },
          origin: 'BEDROCK',
          configuredProfile: profile,
          transport: {
            latencyMs: 10,
            preflightTokens: method === 'mantle' ? 32 : null,
            preflightMethod: method,
            requestBytes: expect.any(Number),
            stopReason: 'end_turn',
          },
          model: null,
          inputTokens: 70,
          outputTokens: 60,
          outcome: 'EXTRACTED',
        },
      },
    });
    expect(record.observation).toMatchObject({
      amountCents: 1000000,
      currency: 'USD',
      dueDate: '2026-12-01',
      excerpt: request.originalText,
    });
    expect(await revisions()).toEqual(before);
    expect(provider.configuredProfile).toBe(profile);
    expect(await db.client.obligationRevision.count()).toBe(3);
    expect((await createServices(db.client).evaluate(proposal)).results.original).toMatchObject({
      selectionEligibility: 'BLOCKED',
    });
  },
);

test('grounded shared-obligation evidence retains both observations and blocks selection', async () => {
  const { balanceSource, balanceReport } = await import('./extraction.corpus.js');
  const raw = balanceReport(true, true);
  provider = {
    origin: 'BEDROCK',
    infer: async () => ({ raw, model: null, inputTokens: 100, outputTokens: 75 }),
  };
  const revisions = () => db.client.obligationRevision.findMany({ orderBy: { id: 'asc' } });
  const before = await revisions();
  const response = await post('/api/evidence/extract', {
    ...request,
    expectedProvider: 'BEDROCK',
    originalText: balanceSource,
  });
  expect(response.status).toBe(201);
  const record = (await createServices(db.client).evidence({ limit: 1 })).items[0]!;
  expect(record).toMatchObject({
    status: 'PENDING_REVIEW',
    material: true,
    humanCorrections: null,
    observation: { amountCents: null },
    extraction: {
      rawOutput: raw,
      metadata: {
        outcome: 'NEEDS_RESOLUTION',
        validated: { ambiguities: JSON.parse(raw).ambiguities },
      },
    },
  });
  expect(record.extraction?.metadata.validated?.candidates.map((c) => c.amountCents)).toEqual([
    1000000, 800000,
  ]);
  expect(await revisions()).toEqual(before);
  const decision = await createServices(db.client).evaluate(proposal);
  expect(decision.results.original.selectionEligibility).toBe('BLOCKED');
  const { snapshotVersion } = (await response.json()) as EvidenceMutationResponse;
  const attempted = await post('/api/decisions/' + decision.id + '/select', {
    expectedSnapshotVersion: snapshotVersion,
    planId: decision.results.plans[0]!.id,
    acknowledgements: { residualPortfolioGaps: false },
  });
  expect(attempted.status).toBe(422);
  expect(await attempted.json()).toMatchObject({ error: { code: 'PLAN_UNSELECTABLE' } });
  expect(await db.client.decisionSelection.count()).toBe(0);
});

test('recovered context persists exactly and only explicit human review appends a revision', async () => {
  const { balanceSource, capturedBalanceRaw } = await import('./extraction.corpus.js');
  provider = {
    origin: 'BEDROCK',
    infer: async () => ({
      raw: capturedBalanceRaw,
      model: null,
      inputTokens: 100,
      outputTokens: 75,
    }),
  };
  const service = createServices(db.client);
  const prior = await service.portfolio();
  const priorRevision = prior.obligationRevisions.find((r) => r.obligationId === 'bill-a')!;
  const initial = await service.evaluate(proposal);
  const submitted = await post('/api/evidence/extract', {
    ...request,
    expectedProvider: 'BEDROCK',
    originalText: balanceSource,
  });
  expect(submitted.status).toBe(201);
  const { evidence, snapshotVersion } = (await submitted.json()) as EvidenceMutationResponse;
  expect(snapshotVersion).toBe(prior.snapshot.version + 1);
  expect(evidence).toMatchObject({
    originalText: balanceSource,
    status: 'PENDING_REVIEW',
    material: true,
    matchedObligationId: null,
    humanCorrections: null,
    observation: { amountCents: null },
    extraction: {
      rawOutput: capturedBalanceRaw,
      metadata: {
        outcome: 'NEEDS_RESOLUTION',
        contextRecovery: {
          version: 'shared-bill-context-v1',
          candidateIndex: 1,
          obligationId: 'bill-a',
          start: 0,
          end: balanceSource.length,
        },
      },
    },
  });
  expect(evidence.extraction?.metadata.validated?.candidates[1]?.spans.at(-1)?.text).toBe(
    balanceSource,
  );
  expect((await service.evidence({ limit: 1 })).items[0]).toEqual(evidence);
  expect((await service.portfolio()).obligationRevisions).toEqual(prior.obligationRevisions);
  expect(await db.client.obligationRevision.count()).toBe(3);
  expect((await service.evaluate(proposal)).results.original.selectionEligibility).toBe('BLOCKED');

  const correction = {
    action: 'CONFIRM',
    reason: 'Human verified the remaining balance against the supplier.',
    expectedSnapshotVersion: snapshotVersion,
    expectedRevisionId: priorRevision.currentRevisionId,
    correction: {
      obligationId: 'bill-a',
      currency: 'USD',
      amountMeaning: 'OUTSTANDING_BALANCE',
      outstandingAmountCents: 800000,
      dueDate: '2026-12-01',
    },
  };
  const reviewed = await post('/api/evidence/' + evidence.id + '/review', correction);
  expect(reviewed.status).toBe(200);
  expect(await reviewed.json()).toMatchObject({
    snapshotVersion: snapshotVersion + 1,
    evidence: {
      status: 'CONFIRMED',
      humanCorrections: correction,
      extraction: evidence.extraction,
      resultingRevisionId: expect.any(String),
    },
  });
  const saved = (await service.evidence({ limit: 1 })).items[0]!;
  expect(saved.extraction).toEqual(evidence.extraction);
  expect(saved.originalText).toBe(balanceSource);
  expect(saved.resultingRevisionId).not.toBe(priorRevision.currentRevisionId);
  expect(await db.client.obligationRevision.count()).toBe(4);
  const stale = await post('/api/decisions/' + initial.id + '/select', {
    expectedSnapshotVersion: initial.snapshotVersion,
    planId: initial.results.plans[0]!.id,
    acknowledgements: { residualPortfolioGaps: false },
  });
  expect(stale.status).toBe(409);
  expect(await db.client.decisionSelection.count()).toBe(0);
});
