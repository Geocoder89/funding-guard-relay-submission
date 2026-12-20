import { afterEach, beforeEach, expect, test } from 'vitest';
import {
  evaluateSnapshot,
  evaluateTransfers,
  generateFundingAlternatives,
} from '@funding-guard/domain';
import { createTestDatabaseSchema } from './database.helpers.js';
import { readFinancialSnapshot } from '../src/persistence/snapshot.js';
import { mainFixture, seedSyntheticDatabase } from '../src/persistence/seed.js';

let db: Awaited<ReturnType<typeof createTestDatabaseSchema>>;
beforeEach(async () => {
  db = await createTestDatabaseSchema();
  await seedSyntheticDatabase(db.client);
});
afterEach(async () => {
  await db?.cleanup();
});
const business = 'business-demo';

async function addOtherBusiness() {
  await db.sql.query(`BEGIN;
    INSERT INTO "Business" (id,currency,"snapshotVersion","asOf","horizonEnd","currentPolicyVersion") VALUES ('other','USD',1,'2026-11-26','2026-12-25',1);
    INSERT INTO "FundingPolicy" ("businessId",version,currency) VALUES ('other',1,'USD');
    INSERT INTO "Project" ("businessId",id) VALUES ('other','other-project');
    INSERT INTO "Account" ("businessId",id,"projectId",currency,"asOf","settledBalanceCents","outgoingTransfersAllowed") VALUES ('other','other-account','other-project','USD','2026-11-26',100,true);
    INSERT INTO "Obligation" ("businessId",id,"projectId","fundingAccountId",currency,status,"currentRevisionId") VALUES ('other','other-bill','other-project','other-account','USD','OPEN','other-revision');
    INSERT INTO "ObligationRevision" ("businessId","obligationId",id,version,"outstandingAmountCents","dueDate",mandatory,"sourceReference","verifiedAt") VALUES ('other','other-bill','other-revision',1,10,NULL,false,'synthetic','2026-11-26');
    COMMIT;`);
}

async function appendRevision(amount = 1_000_000, dueDate: string | null = '2026-12-01') {
  await db.sql.query(
    `INSERT INTO "ObligationRevision" ("businessId","obligationId",id,version,"outstandingAmountCents","dueDate",mandatory,"sourceReference","verifiedAt") VALUES ($1,'bill-a','revision-2',2,$2,$3,false,'synthetic test','2026-11-26')`,
    [business, amount, dueDate],
  );
}

test('Prisma migrations apply to a fresh isolated schema with a clean migration ledger', async () => {
  const fresh = await createTestDatabaseSchema(true);
  try {
    const rows = await fresh.sql.query(
      'SELECT migration_name, finished_at, rolled_back_at FROM "_prisma_migrations"',
    );
    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0]).toMatchObject({
      migration_name: '202611270001_m3a',
      rolled_back_at: null,
    });
    expect(rows.rows[0]?.finished_at).not.toBeNull();
    expect(await seedSyntheticDatabase(fresh.client)).toBe('CREATED');
    expect(await readFinancialSnapshot(fresh.client, business)).toEqual(await mainFixture());
  } finally {
    await fresh.cleanup();
  }
});

test('seed is reproducible, fixture-exact, JSON-safe and validated', async () => {
  expect(await seedSyntheticDatabase(db.client)).toBe('UNCHANGED');
  const snapshot = await readFinancialSnapshot(db.client, business);
  expect(snapshot).toEqual(await mainFixture());
  expect(evaluateSnapshot(snapshot).valid).toBe(true);
  expect(JSON.parse(JSON.stringify(snapshot))).toEqual(snapshot);
  expect(snapshot.dependencies).toHaveLength(2);
  expect(snapshot.milestones).toHaveLength(1);
  expect(snapshot.evidence).toEqual([]);
});

test('repository snapshot runs unchanged evaluator and planner; historical revision is not double counted', async () => {
  await appendRevision();
  const original = await readFinancialSnapshot(db.client, business);
  expect(evaluateSnapshot(original)).toMatchObject({
    valid: true,
    funding: { totalCommittedCents: 2_100_000 },
  });
  expect(
    evaluateTransfers(original, {
      transfers: [{ sourceAccountId: 'A', destinationAccountId: 'B', amountCents: 400_000 }],
    }),
  ).toMatchObject({ valid: true, selectionEligibility: 'ELIGIBLE' });
  await db.sql.query(`BEGIN; SELECT id FROM "Business" WHERE id='business-demo' FOR UPDATE;
    UPDATE "Obligation" SET "currentRevisionId"='revision-2' WHERE "businessId"='business-demo' AND id='bill-a';
    UPDATE "Business" SET "snapshotVersion"="snapshotVersion"+1 WHERE id='business-demo'; COMMIT;`);
  const revised = await readFinancialSnapshot(db.client, business);
  expect(evaluateSnapshot(revised)).toMatchObject({
    valid: true,
    funding: { totalCommittedCents: 2_300_000 },
  });
  expect(
    evaluateTransfers(revised, {
      transfers: [{ sourceAccountId: 'A', destinationAccountId: 'B', amountCents: 400_000 }],
    }),
  ).toMatchObject({
    valid: true,
    postTransferExposure: { receipts: { totalAmountCents: 1_500_000 } },
  });
  const plans = generateFundingAlternatives(revised, { destinationAccountId: 'B' });
  expect(plans).toMatchObject({ valid: true, fundedAmountCents: 400_000, status: 'FULL_PLAN' });
  if (!plans.valid) throw new Error('Expected valid planner result');
  expect(plans.candidates[0]?.transfers.map((t) => t.amountCents)).toEqual([200_000, 200_000]);
  expect(plans.candidates[0]?.evaluation.postTransfer?.totalSettledCents).toBe(2_300_000);
  expect(plans.candidates[0]?.evaluation.postTransferExposure?.receipts.totalAmountCents).toBe(0);
  expect(await db.client.obligationRevision.count()).toBe(4);
  await expect(seedSyntheticDatabase(db.client)).rejects.toThrow('SEED_CONFLICT');
});

test.each(['bill-b-revision-1', 'missing'])(
  'current revision cannot reference another obligation or missing row: %s',
  (revision) => {
    return expect(
      db.sql.query(
        'UPDATE "Obligation" SET "currentRevisionId"=$1 WHERE "businessId"=$2 AND id=\'bill-a\'',
        [revision, business],
      ),
    ).rejects.toMatchObject({ code: '23503' });
  },
);
test('current revision is required at commit and cannot reference another business', async () => {
  await addOtherBusiness();
  await expect(
    db.sql.query(
      `UPDATE "Obligation" SET "currentRevisionId"='other-revision' WHERE "businessId"='business-demo' AND id='bill-a'`,
    ),
  ).rejects.toMatchObject({ code: '23503' });
  await expect(
    db.sql.query(
      `UPDATE "Obligation" SET "currentRevisionId"=NULL WHERE "businessId"='business-demo' AND id='bill-a'`,
    ),
  ).rejects.toMatchObject({ code: '23502' });
  await expect(
    db.sql.query(
      `INSERT INTO "Obligation" ("businessId",id,"projectId","fundingAccountId",currency,status,"currentRevisionId") VALUES ('business-demo','orphan','project-a','A','USD','OPEN','absent')`,
    ),
  ).rejects.toMatchObject({ code: '23503' });
});

test.each([
  `UPDATE "Account" SET "projectId"='other-project' WHERE "businessId"='business-demo' AND id='A'`,
  `UPDATE "Obligation" SET "fundingAccountId"='other-account' WHERE "businessId"='business-demo' AND id='bill-a'`,
  `UPDATE "ExpectedReceipt" SET "destinationAccountId"='other-account' WHERE "businessId"='business-demo' AND id='receipt-a'`,
  `UPDATE "Dependency" SET "fromObligationId"='other-bill' WHERE "businessId"='business-demo' AND id='dependency-bill-a'`,
  `INSERT INTO "TransferPermission" ("businessId","policyVersion","sourceAccountId","destinationAccountId",allowed) VALUES ('business-demo',1,'other-account','B',true)`,
])('database rejects cross-business references %#', async (sql) => {
  await addOtherBusiness();
  await expect(db.sql.query(sql)).rejects.toMatchObject({ code: '23503' });
  expect((await readFinancialSnapshot(db.client, business)).accounts).toHaveLength(3);
});

test.each([
  `INSERT INTO "AccountReserve" SELECT * FROM "AccountReserve" LIMIT 1`,
  `INSERT INTO "TransferPermission" SELECT * FROM "TransferPermission" LIMIT 1`,
  `INSERT INTO "FundingPolicy" ("businessId",version,currency) VALUES ('business-demo',1,'USD')`,
  `INSERT INTO "Dependency" SELECT "businessId",'duplicate',"fromNodeType","toNodeType",relationship,"fromObligationId","fromMilestoneId","toMilestoneId","toReceiptId" FROM "Dependency" WHERE id='dependency-bill-a'`,
  `INSERT INTO "Dependency" SELECT "businessId",'duplicate',"fromNodeType","toNodeType",relationship,"fromObligationId","fromMilestoneId","toMilestoneId","toReceiptId" FROM "Dependency" WHERE id='dependency-receipt-a'`,
  `INSERT INTO "ObligationRevision" ("businessId","obligationId",id,version,"outstandingAmountCents",mandatory,"sourceReference","verifiedAt") VALUES ('business-demo','bill-a','different-id',1,800000,false,'synthetic','2026-11-26')`,
])('database rejects duplicate integrity relationships %#', (sql) =>
  expect(db.sql.query(sql)).rejects.toMatchObject({ code: '23505' }),
);

test.each([
  `UPDATE "Account" SET "settledBalanceCents"=-1 WHERE id='A'`,
  `UPDATE "ExpectedReceipt" SET "amountCents"=-1 WHERE id='receipt-a'`,
  `INSERT INTO "AccountReserve" ("businessId","policyVersion","accountId","hardReserveCents","softReserveCents") VALUES ('business-demo',1,'A',-1,0)`,
  `INSERT INTO "ObligationRevision" ("businessId","obligationId",id,version,"outstandingAmountCents",mandatory,"sourceReference","verifiedAt") VALUES ('business-demo','bill-a','bad-money',2,-1,false,'synthetic','2026-11-26')`,
])('database rejects negative monetary values %#', (sql) =>
  expect(db.sql.query(sql)).rejects.toMatchObject({ code: '23514' }),
);

test('valid PostgreSQL bigint outside JS safe range fails at repository boundary', async () => {
  await db.sql.query(`UPDATE "Account" SET "settledBalanceCents"=9007199254740992 WHERE id='A'`);
  await expect(readFinancialSnapshot(db.client, business)).rejects.toThrow('UNSAFE_INTEGER');
});

test.each([
  `UPDATE "Dependency" SET "fromNodeType"='MILESTONE' WHERE id='dependency-bill-a'`,
  `UPDATE "Dependency" SET "fromMilestoneId"='milestone-a' WHERE id='dependency-bill-a'`,
  `UPDATE "Dependency" SET "toNodeType"='RECEIPT',"toMilestoneId"=NULL,"toReceiptId"='receipt-a' WHERE id='dependency-bill-a'`,
  `UPDATE "Dependency" SET "fromNodeType"='MILESTONE',"fromObligationId"=NULL,"fromMilestoneId"='milestone-a' WHERE id='dependency-bill-a'`,
])('typed endpoints reject inconsistent shapes and self-loops %#', (sql) =>
  expect(db.sql.query(sql)).rejects.toMatchObject({ code: '23514' }),
);

test('graph cycles and cross-type ID collisions fail through domain validation', async () => {
  await db.sql
    .query(`INSERT INTO "Milestone" ("businessId",id,"projectId",name,status) VALUES ('business-demo','m2','project-a','Second','PENDING');
    INSERT INTO "Dependency" ("businessId",id,"fromNodeType","toNodeType",relationship,"fromMilestoneId","toMilestoneId") VALUES
    ('business-demo','edge1','MILESTONE','MILESTONE','COMPLETION_PREREQUISITE','milestone-a','m2'),
    ('business-demo','edge2','MILESTONE','MILESTONE','COMPLETION_PREREQUISITE','m2','milestone-a');`);
  await expect(readFinancialSnapshot(db.client, business)).rejects.toThrow('INVALID_SNAPSHOT');
  await db.sql.query(
    `DELETE FROM "Dependency" WHERE id='edge2'; INSERT INTO "Project" VALUES ('business-demo','A');`,
  );
  await expect(readFinancialSnapshot(db.client, business)).rejects.toThrow('INVALID_SNAPSHOT');
});

test('nullable dates round-trip without timezone drift; required graph arrays remain present', async () => {
  await appendRevision(800_000, null);
  await db.sql.query(
    `UPDATE "Obligation" SET "currentRevisionId"='revision-2' WHERE id='bill-a'; UPDATE "Milestone" SET "targetDate"=NULL; UPDATE "ExpectedReceipt" SET "expectedDate"=NULL;`,
  );
  const snapshot = await readFinancialSnapshot(db.client, business);
  expect(snapshot.asOf).toBe('2026-11-26');
  expect(snapshot.horizonEnd).toBe('2026-12-25');
  expect(snapshot.obligations[0]?.dueDate).toBeNull();
  expect(snapshot.milestones[0]?.targetDate).toBeNull();
  expect(snapshot.expectedReceipts[0]?.expectedDate).toBeNull();
  expect(generateFundingAlternatives(snapshot, { destinationAccountId: 'B' })).toMatchObject({
    status: 'BLOCKED_BY_EVIDENCE',
  });
  await db.sql.query('DELETE FROM "Dependency"; DELETE FROM "Milestone";');
  const empty = await readFinancialSnapshot(db.client, business);
  expect(empty.dependencies).toEqual([]);
  expect(empty.milestones).toEqual([]);
});

test('missing business, missing reserves and seed conflicts fail explicitly', async () => {
  await expect(readFinancialSnapshot(db.client, 'unknown')).rejects.toThrow('BUSINESS_NOT_FOUND');
  await db.sql.query(
    `BEGIN; INSERT INTO "FundingPolicy" ("businessId",version,currency) VALUES ('business-demo',2,'USD'); UPDATE "Business" SET "currentPolicyVersion"=2 WHERE id='business-demo'; COMMIT;`,
  );
  await expect(readFinancialSnapshot(db.client, business)).rejects.toThrow('INVALID_SNAPSHOT');
  await expect(seedSyntheticDatabase(db.client)).rejects.toThrow();
});

test('seed refuses unrelated data without resetting it', async () => {
  await addOtherBusiness();
  await expect(seedSyntheticDatabase(db.client)).rejects.toThrow('SEED_CONFLICT');
  expect(await db.client.business.count()).toBe(2);
});

test.each([
  `UPDATE "ObligationRevision" SET "outstandingAmountCents"=1`,
  `DELETE FROM "ObligationRevision"`,
  `UPDATE "FundingPolicy" SET currency='USD'`,
  `UPDATE "AccountReserve" SET "softReserveCents"=1`,
  `DELETE FROM "TransferPermission"`,
])('history cannot be overwritten or deleted %#', (sql) =>
  expect(db.sql.query(sql)).rejects.toMatchObject({ code: '55000' }),
);

test('evidence retains source and original extraction while mapping only risk metadata', async () => {
  await db.sql.query(
    `INSERT INTO "Evidence" ("businessId",id,"matchedObligationId","comparedRevisionId",status,material,"sourceType","sourceReference","originalText","observedAt","originalAiOutput","extractedFields") VALUES ('business-demo','evidence-test','bill-a','bill-a-revision-1','PENDING_REVIEW',true,'SYNTHETIC','fixture','Synthetic supplier revision','2026-11-26','{"amount":1000000}','{"amount":1000000}')`,
  );
  const snapshot = await readFinancialSnapshot(db.client, business);
  expect(snapshot.evidence).toEqual([
    {
      id: 'evidence-test',
      businessId: business,
      matchedObligationId: 'bill-a',
      status: 'PENDING_REVIEW',
      material: true,
    },
  ]);
  expect(generateFundingAlternatives(snapshot, { destinationAccountId: 'B' })).toMatchObject({
    status: 'BLOCKED_BY_EVIDENCE',
    selectionEligibility: 'BLOCKED',
  });
  await expect(
    db.sql.query(`UPDATE "Evidence" SET "originalText"='overwritten'`),
  ).rejects.toMatchObject({ code: '55000' });
  await expect(db.sql.query(`UPDATE "Evidence" SET "originalAiOutput"='{}'`)).rejects.toMatchObject(
    { code: '55000' },
  );
  await expect(db.sql.query('DELETE FROM "Evidence"')).rejects.toMatchObject({ code: '55000' });
});

test('selection constraints prepare one final choice and scoped idempotency; history is immutable', async () => {
  await db.sql
    .query(`INSERT INTO "DecisionEvaluation" ("businessId",id,"snapshotVersion","policyVersion","engineVersion","asOf","horizonEnd",inputs,results) VALUES ('business-demo','decision1',1,1,'m2b.0','2026-11-26','2026-12-25','{}','{}'), ('business-demo','decision2',1,1,'m2b.0','2026-11-26','2026-12-25','{}','{}');
    INSERT INTO "DecisionSelection" ("businessId",id,"decisionId",operation,"idempotencyKey","requestHash","planId",acknowledgements) VALUES ('business-demo','selection1','decision1','SELECT_DECISION','key1','hash1','plan1','{}');`);
  await expect(
    db.sql.query(
      `INSERT INTO "DecisionSelection" ("businessId",id,"decisionId",operation,"idempotencyKey","requestHash","planId",acknowledgements) VALUES ('business-demo','selection2','decision1','SELECT_DECISION','key2','hash2','plan1','{}')`,
    ),
  ).rejects.toMatchObject({ code: '23505' });
  await expect(
    db.sql.query(
      `INSERT INTO "DecisionSelection" ("businessId",id,"decisionId",operation,"idempotencyKey","requestHash","planId",acknowledgements) VALUES ('business-demo','selection3','decision2','SELECT_DECISION','key1','different-hash','plan1','{}')`,
    ),
  ).rejects.toMatchObject({ code: '23505' });
  await expect(db.sql.query(`UPDATE "DecisionEvaluation" SET results='{}'`)).rejects.toMatchObject({
    code: '55000',
  });
  await expect(db.sql.query(`DELETE FROM "DecisionSelection"`)).rejects.toMatchObject({
    code: '55000',
  });
});

test('Repeatable Read keeps version and rows coherent across a synchronized concurrent commit', async () => {
  const writer = await db.sql.connect();
  let reading: Promise<Awaited<ReturnType<typeof readFinancialSnapshot>>> | undefined;
  try {
    await writer.query('BEGIN');
    await writer.query(`SELECT id FROM "Business" WHERE id='business-demo' FOR UPDATE`);
    // Reader can capture the old Business version, then must wait before reading accounts.
    await writer.query('LOCK TABLE "Account" IN ACCESS EXCLUSIVE MODE');
    reading = readFinancialSnapshot(db.client, business);
    const observed = reading.then(
      (value) => ({ value }),
      (error) => ({ error }),
    );
    let waiting = false;
    const deadline = Date.now() + 5_000;
    while (Date.now() < deadline) {
      const locks = await db.sql.query(
        `SELECT 1 FROM pg_locks l JOIN pg_stat_activity a ON a.pid=l.pid WHERE a.application_name=$1 AND l.relation='"Account"'::regclass AND NOT l.granted`,
        [db.schema],
      );
      if (locks.rowCount) {
        waiting = true;
        break;
      }
    }
    expect(waiting).toBe(true); // Database lock acknowledgement, not an arbitrary timing sleep.
    await writer.query(`UPDATE "Account" SET "settledBalanceCents"=1300000 WHERE id='A'`);
    await writer.query(`UPDATE "Business" SET "snapshotVersion"=2 WHERE id='business-demo'`);
    await writer.query('COMMIT');
    const result = await observed;
    if ('error' in result) throw result.error;
    expect(result.value.version).toBe(1);
    expect(result.value.accounts[0]?.settledBalanceCents).toBe(1_200_000);
    const next = await readFinancialSnapshot(db.client, business);
    expect(next.version).toBe(2);
    expect(next.accounts[0]?.settledBalanceCents).toBe(1_300_000);
  } finally {
    await writer.query('ROLLBACK');
    writer.release();
    await reading?.catch(() => undefined);
  }
});
