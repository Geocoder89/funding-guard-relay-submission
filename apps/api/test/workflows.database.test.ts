import { deferred } from './intelligence.corpus.js';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createTestDatabaseSchema } from './database.helpers.js';
import { seedSyntheticDatabase } from '../src/persistence/seed.js';
import { createServices } from '../src/application/services.js';
import { mockIntelligenceProvider } from '../src/application/intelligence.js';
import { createApp } from '../src/http/app.js';
import { evaluateTransfers, generateFundingAlternatives } from '@funding-guard/domain';
import type { EvidenceRequest, SavedDecision, SelectionRequest } from '@funding-guard/contracts';
let db: Awaited<ReturnType<typeof createTestDatabaseSchema>>;
let service: ReturnType<typeof createServices>;
beforeEach(async () => {
  db = await createTestDatabaseSchema();
  await seedSyntheticDatabase(db.client);
  service = createServices(db.client);
});
afterEach(async () => {
  await db?.cleanup();
});
const original = {
  transfers: [{ sourceAccountId: 'A', destinationAccountId: 'B', amountCents: 400_000 }],
  alternativeDestinationAccountId: 'B',
};
function evidence(version = 1): EvidenceRequest {
  return {
    expectedSnapshotVersion: version,
    sourceType: 'SUPPLIER_EMAIL',
    sourceReference: 'synthetic/email',
    originalText: 'Outstanding USD 10000 due 2026-12-01.',
    observedAt: '2026-11-26T12:00:00Z',
    observation: {
      candidateObligationId: 'bill-a',
      comparedRevisionId: 'bill-a-revision-1',
      amountCents: 1_000_000,
      amountMeaning: 'OUTSTANDING_BALANCE',
      currency: 'USD',
      dueDate: '2026-12-01',
      excerpt: 'USD 10000',
      ambiguities: [],
    },
  };
}
const confirm = (version = 2) => ({
  action: 'CONFIRM',
  expectedSnapshotVersion: version,
  expectedRevisionId: 'bill-a-revision-1',
  reason: 'Verified replacement outstanding balance',
  correction: {
    obligationId: 'bill-a',
    currency: 'USD',
    amountMeaning: 'OUTSTANDING_BALANCE',
    outstandingAmountCents: 1_000_000,
    dueDate: '2026-12-01',
  },
});
function selectRequest(
  d: SavedDecision,
  planId = d.results.plans[0]?.id ?? 'missing',
  ack = false,
): SelectionRequest {
  return {
    planId,
    expectedSnapshotVersion: d.snapshotVersion,
    acknowledgements: { residualPortfolioGaps: ack },
  };
}

test('full product journey preserves immutable originals and records only a simulated choice', async () => {
  const initial = await service.evaluate(original);
  expect(initial.results.original).toEqual(
    evaluateTransfers(initial.inputs.snapshot, { transfers: original.transfers }),
  );
  expect(initial.results.alternatives).toEqual(
    generateFundingAlternatives(initial.inputs.snapshot, { destinationAccountId: 'B' }),
  );
  expect(initial.results.plans).toHaveLength(1);
  expect(initial.results.plans[0]?.roles).toEqual(['ORIGINAL', 'ALTERNATIVE']);
  const pending = await service.submit(evidence());
  expect(pending.snapshotVersion).toBe(2);
  expect(pending.evidence.material).toBe(true);
  expect((await service.portfolio()).snapshot.obligations[0]?.outstandingAmountCents).toBe(800_000);
  await expect(service.select(initial.id, 'old', selectRequest(initial))).rejects.toMatchObject({
    status: 409,
  });
  const blocked = await service.evaluate(original);
  await expect(service.select(blocked.id, 'pending', selectRequest(blocked))).rejects.toMatchObject(
    { status: 422, code: 'PLAN_UNSELECTABLE' },
  );
  const reviewed = await service.review(pending.evidence.id, confirm());
  expect(reviewed.snapshotVersion).toBe(3);
  expect(reviewed.evidence.status).toBe('CONFIRMED');
  expect(reviewed.evidence.originalText).toBe(evidence().originalText);
  const before = (await service.portfolio()).snapshot;
  expect(before.obligations[0]?.outstandingAmountCents).toBe(1_000_000);
  expect(before.accounts.map((a) => a.settledBalanceCents)).toEqual([1_200_000, 300_000, 800_000]);
  const revised = await service.evaluate(original);
  expect(revised.results.original).toMatchObject({
    funding: 'NEW_OR_WORSENED_GAPS',
    postTransfer: { totalObligationShortfallCents: 200_000 },
    postTransferExposure: { receipts: { totalAmountCents: 1_500_000 } },
  });
  await expect(
    service.select(revised.id, 'bad-original', selectRequest(revised)),
  ).rejects.toMatchObject({ code: 'PLAN_UNSELECTABLE' });
  const plan = revised.results.plans.find((p) => p.roles.includes('ALTERNATIVE'))!;
  expect(plan.transfers).toEqual([
    { sourceAccountId: 'A', destinationAccountId: 'B', amountCents: 200_000 },
    { sourceAccountId: 'C', destinationAccountId: 'B', amountCents: 200_000 },
  ]);
  const selection = await service.select(revised.id, 'chosen', selectRequest(revised, plan.id));
  expect(await service.select(revised.id, 'chosen', selectRequest(revised, plan.id))).toEqual(
    selection,
  );
  expect((await service.portfolio()).snapshot).toEqual(before);
  expect(
    (await service.decision(initial.id)).decision.inputs.snapshot.obligations[0]
      ?.outstandingAmountCents,
  ).toBe(800_000);
  expect((await service.decision(initial.id)).current.stale).toBe(true);
  expect(await db.client.obligationRevision.count()).toBe(4);
  expect(await db.client.decisionSelection.count()).toBe(1);
  await expect(
    db.sql.query(
      `UPDATE "ObligationRevision" SET "outstandingAmountCents"=1 WHERE id='bill-a-revision-1'`,
    ),
  ).rejects.toMatchObject({ code: '55000' });
  const history = await service.evidence({ limit: 20 });
  expect(history.items[0]?.resultingRevisionId).toBe(reviewed.evidence.resultingRevisionId);
  expect(history.items[0]?.humanCorrections).toMatchObject(confirm());
});
test('HTTP integration uses strict contracts and fixed server-side business', async () => {
  const server = createApp(service).listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Address');
  const base = `http://127.0.0.1:${address.port}`;
  try {
    const portfolio = await fetch(`${base}/api/portfolio`);
    expect(portfolio.status).toBe(200);
    expect(await portfolio.json()).toMatchObject({
      snapshot: { businessId: 'business-demo', version: 1 },
    });
    const response = await fetch(`${base}/api/decisions/evaluate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(original),
    });
    expect(response.status).toBe(201);
    const decision = (await response.json()) as SavedDecision;
    const request = () =>
      fetch(`${base}/api/decisions/${decision.id}/select`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'http-key' },
        body: JSON.stringify(selectRequest(decision)),
      });
    const first = await request();
    const second = await request();
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(await second.json()).toEqual(await first.json());
    const list = await fetch(`${base}/api/decisions?limit=1`);
    expect(JSON.stringify(await list.json())).not.toContain('requestHash');
    expect((await fetch(`${base}/api/decisions/other-business-id`)).status).toBe(404);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
test.each([
  { candidateObligationId: null, comparedRevisionId: null },
  { amountMeaning: 'INVOICE_TOTAL' },
  { amountMeaning: 'CHANGE' },
  { amountMeaning: 'PAYMENT' },
  { amountMeaning: 'UNKNOWN' },
  { currency: null },
  { currency: 'CAD' },
  { amountCents: null },
  { dueDate: null },
  { ambiguities: ['Unclear whether paid'] },
])('unresolved potentially material observation blocks selection %#', async (extra) => {
  const request = evidence();
  const pending = await service.submit({
    ...request,
    observation: { ...request.observation, ...extra },
  });
  expect(pending.evidence.material).toBe(true);
  expect(pending.evidence.status).toBe('PENDING_REVIEW');
  const d = await service.evaluate(original);
  await expect(service.select(d.id, 'blocked', selectRequest(d))).rejects.toMatchObject({
    status: 422,
  });
  expect(await db.client.decisionSelection.count()).toBe(0);
});
test.each([
  {
    name: 'contradictory amount with exact source excerpt',
    text: evidence().originalText,
    excerpt: 'USD 10000',
  },
  {
    name: 'contradictory amount with missing excerpt',
    text: evidence().originalText,
    excerpt: null,
  },
  {
    name: 'matching fields and exact excerpt',
    text: 'Outstanding USD 8000 due 2026-12-01.',
    excerpt: 'USD 8000',
  },
  {
    name: 'matching fields with missing excerpt',
    text: 'Outstanding USD 8000 due 2026-12-01.',
    excerpt: null,
  },
])('unverified manual evidence remains material: $name', async ({ text, excerpt }) => {
  const r = evidence();
  const observation = { ...r.observation, amountCents: 800_000, excerpt };
  const pending = await service.submit({ ...r, originalText: text, observation });
  expect(pending).toMatchObject({
    snapshotVersion: 2,
    evidence: {
      material: true,
      status: 'PENDING_REVIEW',
      originalText: text,
      observation,
    },
  });
  const row = await db.client.evidence.findFirstOrThrow();
  expect(row.originalAiOutput).toBeNull();
  expect(row.extractionMetadata).toEqual({ origin: 'MANUAL', schemaVersion: 1 });
  const d = await service.evaluate(original);
  await expect(service.select(d.id, 'unverified', selectRequest(d))).rejects.toMatchObject({
    status: 422,
    code: 'PLAN_UNSELECTABLE',
  });
  expect(await db.client.decisionSelection.count()).toBe(0);
  expect(await db.client.obligationRevision.count()).toBe(3);
  expect((await service.evidence({ limit: 20 })).items[0]).toEqual(pending.evidence);
});
test('human resolves unknown identity and amount meaning explicitly', async () => {
  const r = evidence();
  const p = await service.submit({
    ...r,
    observation: {
      ...r.observation,
      candidateObligationId: null,
      comparedRevisionId: null,
      amountMeaning: 'CHANGE',
      currency: null,
      dueDate: null,
    },
  });
  const reviewed = await service.review(p.evidence.id, confirm());
  expect(reviewed.evidence.status).toBe('CONFIRMED');
  expect(reviewed.evidence.observation.amountMeaning).toBe('CHANGE');
  expect((await service.portfolio()).snapshot.obligations[0]?.outstandingAmountCents).toBe(
    1_000_000,
  );
});
test('dismissal preserves reason/source without changing verified bill; repeated transition rejected', async () => {
  const p = await service.submit(evidence());
  const result = await service.review(p.evidence.id, {
    action: 'DISMISS',
    expectedSnapshotVersion: 2,
    expectedRevisionId: 'bill-a-revision-1',
    reason: 'Duplicate message',
  });
  expect(result.snapshotVersion).toBe(3);
  expect(result.evidence).toMatchObject({
    status: 'DISMISSED',
    reviewReason: 'Duplicate message',
    originalText: evidence().originalText,
  });
  expect((await service.portfolio()).snapshot.obligations[0]?.outstandingAmountCents).toBe(800_000);
  expect(await db.client.obligationRevision.count()).toBe(3);
  await expect(service.review(p.evidence.id, { ...confirm(3) })).rejects.toMatchObject({
    status: 422,
    code: 'EVIDENCE_ALREADY_REVIEWED',
  });
});
test('stale version and revision cannot review; submission is also version checked', async () => {
  const p = await service.submit(evidence());
  await expect(service.submit(evidence())).rejects.toMatchObject({ code: 'STALE_SNAPSHOT' });
  await expect(service.review(p.evidence.id, confirm(1))).rejects.toMatchObject({
    code: 'STALE_SNAPSHOT',
  });
  await expect(
    service.review(p.evidence.id, { ...confirm(), expectedRevisionId: 'other' }),
  ).rejects.toMatchObject({ code: 'STALE_REVISION' });
  expect(await db.client.obligationRevision.count()).toBe(3);
});
async function persistedReviewState() {
  return {
    business: await db.client.business.findMany(),
    accounts: await db.client.account.findMany({ orderBy: { id: 'asc' } }),
    obligations: await db.client.obligation.findMany({ orderBy: { id: 'asc' } }),
    revisions: await db.client.obligationRevision.findMany({ orderBy: { id: 'asc' } }),
    evidence: await db.client.evidence.findMany({ orderBy: { id: 'asc' } }),
    selections: await db.client.decisionSelection.findMany(),
  };
}
const invalidCorrection = () => ({
  ...confirm(),
  correction: { ...confirm().correction, outstandingAmountCents: Number.MAX_SAFE_INTEGER },
});
test('invalid correction returns 422 without changing any persisted state and releases lock', async () => {
  const p = await service.submit(evidence());
  const before = await persistedReviewState();
  await expect(service.review(p.evidence.id, invalidCorrection())).rejects.toMatchObject({
    status: 422,
    code: 'INVALID_FINANCIAL_CORRECTION',
  });
  expect(await persistedReviewState()).toEqual(before);
  expect((await service.review(p.evidence.id, confirm())).snapshotVersion).toBe(3);
});
async function postReview(id: string, body: unknown) {
  const server = createApp(service).listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Address');
  try {
    const response = await fetch(`http://127.0.0.1:${address.port}/api/evidence/${id}/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: (await response.json()) as unknown };
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}
test('HTTP rejects correction-induced aggregate overflow with stable 422 and unchanged state', async () => {
  const p = await service.submit(evidence());
  const before = await persistedReviewState();
  expect(await postReview(p.evidence.id, invalidCorrection())).toEqual({
    status: 422,
    body: { error: { code: 'INVALID_FINANCIAL_CORRECTION', correlationId: expect.any(String) } },
  });
  expect(await persistedReviewState()).toEqual(before);
});
test('pre-existing corrupt aggregate remains HTTP 500 for a valid correction', async () => {
  const p = await service.submit(evidence());
  // Synthetic corruption is individually safe but overflows the portfolio total.
  await db.sql.query(`BEGIN; SELECT id FROM "Business" FOR UPDATE;
    UPDATE "Account" SET "settledBalanceCents"=9007199254740991 WHERE id='A';
    UPDATE "Business" SET "snapshotVersion"=3; COMMIT;`);
  const before = await persistedReviewState();
  await expect(service.review(p.evidence.id, confirm(3))).rejects.toThrow('INVALID_SNAPSHOT');
  expect(await postReview(p.evidence.id, confirm(3))).toEqual({
    status: 500,
    body: { error: { code: 'INTERNAL_ERROR', correlationId: expect.any(String) } },
  });
  expect(await persistedReviewState()).toEqual(before);
});
test('unexpected post-mutation corruption stays HTTP 500 and rolls back the entire review', async () => {
  const p = await service.submit(evidence());
  // Test-only fault after revision/pointer/review writes; final snapshot validation must roll all back.
  await db.sql.query(`CREATE FUNCTION corrupt_review() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN UPDATE "Account" SET "settledBalanceCents"=9007199254740991 WHERE id='A'; RETURN NEW; END $$;
    CREATE TRIGGER corrupt_review AFTER UPDATE ON "Evidence" FOR EACH ROW EXECUTE FUNCTION corrupt_review();`);
  const before = await persistedReviewState();
  expect(await postReview(p.evidence.id, confirm())).toEqual({
    status: 500,
    body: { error: { code: 'INTERNAL_ERROR', correlationId: expect.any(String) } },
  });
  expect(await persistedReviewState()).toEqual(before);
  await db.sql.query('DROP TRIGGER corrupt_review ON "Evidence"');
  expect((await service.review(p.evidence.id, confirm())).snapshotVersion).toBe(3);
});
test('successful replay survives financial update and hash conflicts cover every semantic field', async () => {
  const d = await service.evaluate(original);
  const request = selectRequest(d);
  const selected = await service.select(d.id, 'stable', request);
  await service.submit(evidence());
  expect(await service.select(d.id, 'stable', request)).toEqual(selected);
  for (const [id, r] of [
    ['other', request],
    [d.id, { ...request, planId: 'other' }],
    [d.id, { ...request, expectedSnapshotVersion: 2 }],
    [d.id, { ...request, acknowledgements: { residualPortfolioGaps: true } }],
  ] as const)
    await expect(service.select(id, 'stable', r)).rejects.toMatchObject({
      status: 409,
      code: 'IDEMPOTENCY_CONFLICT',
    });
  await expect(service.select(d.id, 'new-key', request)).rejects.toMatchObject({
    code: 'DECISION_ALREADY_SELECTED',
  });
  expect(await db.client.decisionSelection.count()).toBe(1);
});
test('unknown plans and no-plan evaluations cannot fabricate a selection', async () => {
  const d = await service.evaluate({ transfers: [], alternativeDestinationAccountId: 'A' });
  expect(d.results.plans).toEqual([]);
  expect(d.results.alternatives).toMatchObject({ coverage: 'NO_FUNDING_NEEDED' });
  await expect(service.select(d.id, 'missing', selectRequest(d))).rejects.toMatchObject({
    code: 'PLAN_NOT_FOUND',
  });
  await expect(service.select('unknown', 'key', selectRequest(d))).rejects.toMatchObject({
    code: 'DECISION_NOT_FOUND',
  });
  expect(await db.client.decisionSelection.count()).toBe(0);
});
test('prohibited transfer stays diagnostic and is never selected', async () => {
  const d = await service.evaluate({
    transfers: [{ sourceAccountId: 'B', destinationAccountId: 'A', amountCents: 100 }],
    alternativeDestinationAccountId: null,
  });
  expect(d.results.original).toMatchObject({ movement: 'PROHIBITED' });
  await expect(service.select(d.id, 'prohibited', selectRequest(d))).rejects.toMatchObject({
    code: 'PLAN_UNSELECTABLE',
  });
});
test('partial funding and unrelated remaining gaps require explicit acknowledgement', async () => {
  // Test-only writer follows the shared business lock/version protocol.
  await db.sql.query(
    `BEGIN; SELECT id FROM "Business" WHERE id='business-demo' FOR UPDATE; UPDATE "Account" SET "settledBalanceCents"=800000 WHERE id='A'; UPDATE "Business" SET "snapshotVersion"=2 WHERE id='business-demo'; COMMIT;`,
  );
  const d = await service.evaluate({ transfers: [], alternativeDestinationAccountId: 'B' });
  expect(d.results.alternatives).toMatchObject({
    coverage: 'PARTIAL_PLAN',
    residualTargetGapCents: 200_000,
  });
  await expect(service.select(d.id, 'partial', selectRequest(d))).rejects.toMatchObject({
    code: 'RESIDUAL_GAPS_ACKNOWLEDGEMENT_REQUIRED',
  });
  expect(await db.client.decisionSelection.count()).toBe(0);
  expect(await service.select(d.id, 'partial', selectRequest(d, undefined, true))).toMatchObject({
    simulated: true,
  });
  expect((await service.portfolio()).snapshot.version).toBe(2);
});
test.each(['engine', 'policy', 'horizon'])('incompatible stored %s is rejected', async (kind) => {
  const d = await service.evaluate(original);
  const row = await db.client.decisionEvaluation.findUniqueOrThrow({
    where: { businessId_id: { businessId: 'business-demo', id: d.id } },
  });
  const copy = await db.client.decisionEvaluation.create({
    data: {
      ...row,
      inputs: row.inputs!,
      results: row.results!,
      id: `copy-${kind}`,
      engineVersion: kind === 'engine' ? 'other' : row.engineVersion,
      policyVersion: row.policyVersion,
      asOf: kind === 'horizon' ? new Date('2026-11-27Z') : row.asOf,
      horizonEnd: kind === 'horizon' ? new Date('2026-12-26Z') : row.horizonEnd,
    },
  });
  if (kind === 'policy')
    await db.sql.query(
      `BEGIN; SELECT id FROM "Business" WHERE id='business-demo' FOR UPDATE; INSERT INTO "FundingPolicy" ("businessId",version,currency) VALUES ('business-demo',2,'USD'); UPDATE "Business" SET "currentPolicyVersion"=2 WHERE id='business-demo'; COMMIT;`,
    );
  await expect(service.select(copy.id, 'incompatible', selectRequest(d))).rejects.toMatchObject({
    code: 'INCOMPATIBLE_DECISION',
  });
});
test('bounded history uses stable timestamp/id cursor and keeps immutable findings', async () => {
  const first = await service.evaluate(original);
  await service.evaluate(original);
  await service.evaluate(original);
  const page = await service.decisions({ limit: 2 });
  expect(page.items).toHaveLength(2);
  expect(page.next).not.toBeNull();
  const next = await service.decisions({ limit: 2, ...page.next! });
  expect(next.items).toHaveLength(1);
  expect(next.items[0]?.decision.id).toBe(first.id);
  expect(new Set([...page.items, ...next.items].map((d) => d.decision.id)).size).toBe(3);
  await expect(service.decision('unknown')).rejects.toMatchObject({ status: 404 });
});

// PostgreSQL itself acknowledges each wait. No arbitrary delay establishes ordering.
async function waitForLock(kind: 'advisory' | 'transactionid' | 'relation') {
  const end = Date.now() + 7000;
  while (Date.now() < end) {
    const rows = await db.sql.query(
      `SELECT 1 FROM pg_locks l JOIN pg_stat_activity a ON a.pid=l.pid WHERE a.application_name=$1 AND l.locktype=$2 AND NOT l.granted`,
      [db.schema, kind],
    );
    if (rows.rowCount) return;
  }
  throw new Error(`Did not observe ${kind} lock wait`);
}
async function orderedRace<A, B>(table: string, first: () => Promise<A>, second: () => Promise<B>) {
  const gate = await db.sql.connect();
  const key = 741933;
  await gate.query('SELECT pg_advisory_lock($1)', [key]);
  await db.sql.query(
    `CREATE FUNCTION test_gate() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_advisory_xact_lock(${key}); RETURN NEW; END $$; CREATE TRIGGER test_gate BEFORE INSERT ON "${table}" FOR EACH ROW EXECUTE FUNCTION test_gate();`,
  );
  const a = first().then(
    (value) => ({ ok: true as const, value }),
    (error) => ({ ok: false as const, error }),
  );
  let b: Promise<{ ok: true; value: B } | { ok: false; error: unknown }> | undefined;
  try {
    await waitForLock('advisory');
    b = second().then(
      (value) => ({ ok: true as const, value }),
      (error) => ({ ok: false as const, error }),
    );
    await waitForLock('transactionid');
    await gate.query('SELECT pg_advisory_unlock($1)', [key]);
    return [await a, await b] as const;
  } finally {
    await gate.query('SELECT pg_advisory_unlock($1)', [key]);
    gate.release();
    await a;
    await b;
  }
}
test('update first: waiting selection rejects stale state after evidence commits', async () => {
  const d = await service.evaluate(original);
  const [update, selection] = await orderedRace(
    'Evidence',
    () => service.submit(evidence()),
    () => service.select(d.id, 'race', selectRequest(d)),
  );
  expect(update.ok).toBe(true);
  expect(selection).toMatchObject({ ok: false, error: { code: 'STALE_SNAPSHOT' } });
  expect(await db.client.decisionSelection.count()).toBe(0);
  expect((await service.portfolio()).snapshot.version).toBe(2);
});
test('selection first: records valid historical choice then evidence advances state', async () => {
  const d = await service.evaluate(original);
  const [selection, update] = await orderedRace(
    'DecisionSelection',
    () => service.select(d.id, 'race', selectRequest(d)),
    () => service.submit(evidence()),
  );
  expect(selection.ok).toBe(true);
  expect(update.ok).toBe(true);
  expect(await db.client.decisionSelection.count()).toBe(1);
  expect((await service.decision(d.id)).current).toEqual({ snapshotVersion: 2, stale: true });
  if (selection.ok)
    expect(await service.select(d.id, 'race', selectRequest(d))).toEqual(selection.value);
});
test('concurrent identical retries persist exactly one selection', async () => {
  const d = await service.evaluate(original);
  const [a, b] = await orderedRace(
    'DecisionSelection',
    () => service.select(d.id, 'same', selectRequest(d)),
    () => service.select(d.id, 'same', selectRequest(d)),
  );
  expect(a.ok).toBe(true);
  expect(b).toEqual(a);
  expect(await db.client.decisionSelection.count()).toBe(1);
  expect((await service.portfolio()).snapshot.version).toBe(1);
});
test('concurrent different keys cannot select the same decision twice', async () => {
  const d = await service.evaluate(original);
  const [a, b] = await orderedRace(
    'DecisionSelection',
    () => service.select(d.id, 'first', selectRequest(d)),
    () => service.select(d.id, 'second', selectRequest(d)),
  );
  expect(a.ok).toBe(true);
  expect(b).toMatchObject({ ok: false, error: { code: 'DECISION_ALREADY_SELECTED' } });
  expect(await db.client.decisionSelection.count()).toBe(1);
});
test('concurrent reviews append one revision and advance version once', async () => {
  const p = await service.submit(evidence());
  const [a, b] = await orderedRace(
    'ObligationRevision',
    () => service.review(p.evidence.id, confirm()),
    () => service.review(p.evidence.id, confirm()),
  );
  expect(a.ok).toBe(true);
  expect(b).toMatchObject({ ok: false, error: { code: 'STALE_SNAPSHOT' } });
  expect(await db.client.obligationRevision.count()).toBe(4);
  expect((await service.portfolio()).snapshot.version).toBe(3);
});

test('review first: selection waits for confirmation then rejects the stale snapshot', async () => {
  const p = await service.submit(evidence());
  const d = await service.evaluate(original);
  const [review, selection] = await orderedRace(
    'ObligationRevision',
    () => service.review(p.evidence.id, confirm()),
    () => service.select(d.id, 'review-race', selectRequest(d)),
  );
  expect(review.ok).toBe(true);
  expect(selection).toMatchObject({ ok: false, error: { status: 409, code: 'STALE_SNAPSHOT' } });
  const state = await service.portfolio();
  expect(state.snapshot.version).toBe(3);
  expect(state.snapshot.obligations.find((o) => o.id === 'bill-a')?.outstandingAmountCents).toBe(
    1_000_000,
  );
  if (review.ok)
    expect(
      state.obligationRevisions.find((o) => o.obligationId === 'bill-a')?.currentRevisionId,
    ).toBe(review.value.evidence.resultingRevisionId);
  expect(await db.client.obligationRevision.count()).toBe(4);
  expect(await db.client.decisionSelection.count()).toBe(0);
  expect((await service.decision(d.id)).current).toEqual({ snapshotVersion: 3, stale: true });
});
test('selection first: pending evidence blocks selection before waiting review can commit', async () => {
  const p = await service.submit(evidence());
  const d = await service.evaluate(original);
  const gate = await db.sql.connect();
  // Selection acquires the business row before reading DecisionEvaluation. Hold that
  // read at PostgreSQL, then observe the review waiting on the business row.
  await gate.query('BEGIN');
  await gate.query('LOCK TABLE "DecisionEvaluation" IN ACCESS EXCLUSIVE MODE');
  const selection = service.select(d.id, 'selection-review-race', selectRequest(d)).then(
    (value) => ({ ok: true as const, value }),
    (error: unknown) => ({ ok: false as const, error }),
  );
  let review: Promise<unknown> | undefined;
  try {
    await waitForLock('relation');
    review = service.review(p.evidence.id, confirm()).then(
      (value) => ({ ok: true, value }),
      (error: unknown) => ({ ok: false, error }),
    );
    await waitForLock('transactionid');
    await gate.query('COMMIT');
    expect(await selection).toMatchObject({
      ok: false,
      error: { status: 422, code: 'PLAN_UNSELECTABLE' },
    });
    expect(await review).toMatchObject({
      ok: true,
      value: { snapshotVersion: 3, evidence: { status: 'CONFIRMED' } },
    });
  } finally {
    await gate.query('ROLLBACK');
    gate.release();
    await selection;
    await review;
  }
  const state = await service.portfolio();
  const history = (await service.evidence({ limit: 20 })).items[0]!;
  expect(state.snapshot.version).toBe(3);
  expect(state.snapshot.obligations.find((o) => o.id === 'bill-a')?.outstandingAmountCents).toBe(
    1_000_000,
  );
  expect(
    state.obligationRevisions.find((o) => o.obligationId === 'bill-a')?.currentRevisionId,
  ).toBe(history.resultingRevisionId);
  expect(await db.client.obligationRevision.count()).toBe(4);
  expect(await db.client.decisionSelection.count()).toBe(0);
  await expect(
    service.select(d.id, 'selection-review-race', selectRequest(d)),
  ).rejects.toMatchObject({ status: 409, code: 'STALE_SNAPSHOT' });
});

test('HTTP intelligence reconciles revised Kitchen and never writes financial records', async () => {
  const pending = await service.submit(evidence());
  await service.review(pending.evidence.id, confirm());
  const decision = await service.evaluate(original);
  const before = await service.portfolio();
  const counters = () =>
    Promise.all([
      db.client.decisionSelection.count(),
      db.client.obligationRevision.count(),
      db.client.evidence.count(),
      db.client.decisionEvaluation.count(),
    ]);
  const counts = await counters();
  const server = createApp(
    createServices(db.client, undefined, undefined, mockIntelligenceProvider),
  ).listen(0, '127.0.0.1');
  try {
    await new Promise<void>((resolve, reject) =>
      server.once('listening', resolve).once('error', reject),
    );
    const address = server.address();
    if (!address || typeof address === 'string') throw Error('No listener');
    const r = await fetch(
      'http://127.0.0.1:' + address.port + '/api/decisions/' + decision.id + '/intelligence',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expectedSnapshotVersion: 3 }),
      },
    );
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({
      decisionId: decision.id,
      snapshotVersion: 3,
      origin: 'MOCK',
      facts: {
        proposal: {
          postTransfer: { totalObligationShortfallCents: 200000 },
          exposureChanges: { newlyExposed: { totalAmountCents: 1500000 } },
        },
        comparison: {
          fundedAmountCents: 400000,
          residualTargetGapCents: 0,
          plan: { postTransfer: { totalFundingGapCents: 0 } },
        },
      },
    });
    expect(await counters()).toEqual(counts);
    expect(await service.portfolio()).toEqual(before);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('pending inference releases database reads and a financial writer makes the result stale', async () => {
  const decision = await service.evaluate(original);
  const entered = deferred<void>();
  const reply = deferred<void>();
  const order = vi.fn<typeof mockIntelligenceProvider.order>(async (input, signal) => {
    entered.resolve();
    await reply.promise;
    return mockIntelligenceProvider.order(input, signal);
  });
  const svc = createServices(db.client, undefined, undefined, {
    origin: 'MOCK' as const,
    identity: 'db-held',
    order,
  });
  const response = svc.intelligence(decision.id, { expectedSnapshotVersion: 1 });
  const rejected = expect(response).rejects.toMatchObject({ status: 409, code: 'STALE_SNAPSHOT' });
  await entered.promise;
  try {
    expect((await service.submit(evidence())).snapshotVersion).toBe(2);
  } finally {
    reply.resolve();
  }
  await rejected;
  await expect(svc.intelligence(decision.id, { expectedSnapshotVersion: 2 })).rejects.toMatchObject(
    { code: 'STALE_DECISION' },
  );
  expect(order).toHaveBeenCalledTimes(1);
  expect(await db.client.evidence.count()).toBe(1);
  expect(await db.client.obligationRevision.count()).toBe(3);
  expect(await db.client.decisionSelection.count()).toBe(0);
});

test.each(['engine', 'policy'])(
  'incompatible %s versions fail before provider dispatch',
  async (kind) => {
    const d = await service.evaluate(original);
    if (kind === 'policy')
      await db.client.fundingPolicy.create({
        data: { businessId: 'business-demo', version: 2, currency: 'USD' },
      });
    const row = await db.client.decisionEvaluation.findUniqueOrThrow({
      where: { businessId_id: { businessId: 'business-demo', id: d.id } },
    });
    const copy = await db.client.decisionEvaluation.create({
      data: {
        ...row,
        inputs: row.inputs!,
        results: row.results!,
        id: 'intelligence-incompatible',
        ...(kind === 'engine' ? { engineVersion: 'obsolete' } : { policyVersion: 2 }),
      },
    });
    const order = vi.fn(mockIntelligenceProvider.order);
    const svc = createServices(db.client, undefined, undefined, {
      origin: 'MOCK' as const,
      identity: 'never-dispatched',
      order,
    });
    await expect(svc.intelligence(copy.id, { expectedSnapshotVersion: 1 })).rejects.toMatchObject({
      status: 409,
      code: 'INCOMPATIBLE_DECISION',
    });
    expect(order).not.toHaveBeenCalled();
  },
);
