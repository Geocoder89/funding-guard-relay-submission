import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { realpathSync } from 'node:fs';
import { mkdtemp, readFile, rm, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createLocalHostedFixtures } from '../scripts/hosted/local-fixtures.js';
import { databaseTestUrl } from './database.helpers.js';
import {
  controlPool,
  createControl,
  digest,
  newToken,
  sessionCookie,
} from '../src/access/control.js';
import { createInviteAdmin } from '../src/access/admin.js';
import { openWorkspaceRegistry } from '../src/access/registry.js';
import { createInferenceAdmin } from '../src/inference/admin.js';
import { createInferenceLedger, verifyLiveStartup } from '../src/inference/ledger.js';
import { brokerRequest, closeBroker, listenBroker } from '../src/inference/broker.js';
import { hostedInference } from '../src/inference/providers.js';
import { liveTransport } from '../src/inference/live.js';
import { riskApproval } from '../src/inference/risk.js';
import { exactCommand, mockCostBound, model, region, sha } from '../src/inference/policy.js';
import type { Payload } from '../src/inference/policy.js';
import { profile } from '../src/application/bedrock.js';
import { kitchenSource } from '../src/application/extraction-provider.js';
import { fixtureNarrativeOrdering } from '../src/application/narrative-runtime.js';
import type { NarrativeInput } from '../src/application/narrative.js';
import { createApp } from '../src/http/app.js';
import type { Pool } from 'pg';
import { durableMarker } from '../src/inference/witness.js';

const origin = 'https://offline.invalid';
const request: Payload = {
  operation: 'EXTRACTION',
  payload: { source: kitchenSource, obligations: [{ id: 'bill-a', projectId: 'project-a' }] },
};
const wire = exactCommand(request, 'BEDROCK')!;
const testSignal = () => AbortSignal.timeout(12000);
const sourceRequest = {
  sourceType: 'SUPPLIER_EMAIL',
  sourceReference: 'Synthetic governed extraction',
  originalText: kitchenSource,
  observedAt: '2026-11-30T12:00:00Z',
  expectedSnapshotVersion: 1,
  expectedProvider: 'BEDROCK',
};
const transfer = {
  transfers: [{ sourceAccountId: 'A', destinationAccountId: 'B', amountCents: 400000 }],
  alternativeDestinationAccountId: 'B',
};
const evidenceRaw = JSON.stringify({
  schemaVersion: 'observation-excerpts-v2',
  ambiguities: [],
  candidates: [
    {
      candidateObligationId: 'bill-a',
      candidateProjectId: 'project-a',
      reportedAmountText: '10,000.00',
      amountCents: 1000000,
      amountMeaning: 'OUTSTANDING_BALANCE',
      currency: 'USD',
      dueDate: '2026-12-01',
      excerpts: [kitchenSource],
      missingFields: [],
      ambiguities: [],
    },
  ],
});
const response = (raw = evidenceRaw, input = 100, output = 20) => ({
  stopReason: 'end_turn' as const,
  serviceTier: { type: 'default' as const },
  usage: { inputTokens: input, outputTokens: output, totalTokens: input + output },
  metrics: { latencyMs: 5 },
  output: { message: { role: 'assistant' as const, content: [{ text: raw }] } },
  $metadata: { requestId: 'offline-governed-call', attempts: 1 },
});

let fixture: Awaited<ReturnType<typeof createLocalHostedFixtures>>;
let root: string;
let witness: string;
let brokerDb: Pool;
let controlDb: Pool;
let operator: Pool;
let control: ReturnType<typeof createControl>;
let invitations: ReturnType<typeof createInviteAdmin>;
let admin: ReturnType<typeof createInferenceAdmin>;
let approval: ReturnType<typeof riskApproval>;
let deadline: Date;
let ledger: ReturnType<typeof createInferenceLedger>;

beforeEach(async () => {
  const now = Date.now();
  deadline = new Date(now + 86400000);
  fixture = await createLocalHostedFixtures(
    databaseTestUrl(),
    deadline,
    ['owner', 'friend-1', 'relay-1'],
    8,
  );
  root = await mkdtemp(join(realpathSync(tmpdir()), 'fgl-'));
  witness = join(root, 'w');
  brokerDb = controlPool(fixture.broker.href);
  controlDb = controlPool(fixture.control.runtime.href);
  operator = controlPool(fixture.control.adminDb.href);
  control = createControl(controlDb, deadline);
  invitations = createInviteAdmin(operator, deadline);
  admin = createInferenceAdmin(operator, witness);
  approval = riskApproval({
    version: 'mvp-estimated-risk-v1',
    ownerAcceptedEstimate: true,
    deploymentId: '2fc46c02-a5e0-49fd-ae13-a6a697d7ce17',
    accountId: '000000000000',
    region,
    profile,
    model,
    configVersion: 'standard-converse-v1',
    reviewedAt: new Date(now - 3000).toISOString(),
    startsAt: new Date(now - 1000).toISOString(),
    expiresAt: deadline.toISOString(),
    contextPlanningTokens: 200000,
    inputMicroUsdPerMillion: 1100000,
    outputMicroUsdPerMillion: 5500000,
    reservationMicroUsd: 240000,
    dispatchCeiling: 40,
    monetaryCeilingMicroUsd: 9600000,
    initialDispatchCeiling: 4,
  });
  await admin.initializeRisk(approval);
  ledger = createInferenceLedger(brokerDb, witness, { kind: 'estimated-risk', approval });
});
afterEach(async () => {
  await Promise.all([brokerDb?.end(), controlDb?.end(), operator?.end()]);
  await fixture?.close();
  if (root) await rm(root, { recursive: true, force: true });
});

async function login(slot: string, operation: 'ISSUE' | 'REPLACE' = 'ISSUE') {
  const issued = (await invitations.change({
    operation,
    slot,
    expires: deadline,
    operator: 'fixture',
    reason: 'Offline live-boundary validation',
  }))!;
  const result = (await control.redeem(issued.code))!;
  const identity = (await control.authenticate(result.token))!;
  return {
    scope: {
      grant: identity.grant_id,
      workspace: identity.id,
      generation: identity.generation,
      digest: digest(result.token).toString('hex'),
    },
    headers: {
      Origin: origin,
      'Content-Type': 'application/json',
      Cookie: sessionCookie + '=' + result.token,
      'X-Workspace-Context': result.session.context,
      'X-CSRF-Token': result.session.csrf,
    },
  };
}
function input(scope: Awaited<ReturnType<typeof login>>['scope'], label: string) {
  return { scope, origin: 'BEDROCK' as const, intent: sha(label), request };
}
async function funded(id: string) {
  return (
    await operator.query(
      'SELECT state, reserved, actual_cost, approval_digest FROM fg_inference.attempt WHERE id=$1',
      [id],
    )
  ).rows[0];
}

test('four owner calls, staged group isolation, consumed allowance and single-use IPC persist across sessions', async () => {
  const owner = await login('owner');
  const friend = await login('friend-1');
  const relay = await login('relay-1');
  expect((await admin.inspect()).policy).toMatchObject({
    eligible_dispatches: 4,
    dispatch_ceiling: 40,
    monetary_ceiling: '9600000',
  });
  await expect(admin.releaseRisk('relay-1', 'RELAY', 1, 'before-verification')).rejects.toThrow(
    'Verification',
  );
  await expect(ledger.reserve(friend.scope, sha('unassigned'), wire)).rejects.toMatchObject({
    code: 'QUOTA',
  });
  await expect(ledger.reserve(relay.scope, sha('unassigned'), wire)).rejects.toMatchObject({
    code: 'QUOTA',
  });
  await expect(
    createInferenceLedger(brokerDb, witness, mockCostBound).reserve(
      owner.scope,
      sha('mock-use'),
      wire,
    ),
  ).rejects.toMatchObject({ code: 'BOUND' });
  const missing = createInferenceLedger(brokerDb, witness, {
    kind: 'estimated-risk',
    approval,
    stillApproved: async () => false,
  });
  await expect(missing.reserve(owner.scope, sha('missing approval'), wire)).rejects.toMatchObject({
    code: 'BOUND',
  });
  const socket = join(root, 'b.sock');
  let calls = 0;
  const transport = liveTransport(async () => {
    calls++;
    return response();
  });
  await expect(
    listenBroker(socket, createInferenceLedger(brokerDb, witness, mockCostBound), transport),
  ).rejects.toThrow('policies must agree');
  const server = await listenBroker(socket, ledger, transport);
  try {
    const first = input(owner.scope, 'first call');
    await expect(
      brokerRequest(socket, '/reserve', { ...first, origin: 'MOCK' }, testSignal()),
    ).rejects.toMatchObject({ code: 'MISMATCH' });
    const reserved = await brokerRequest(socket, '/reserve', first, testSignal());
    if (!('id' in reserved)) throw Error('Expected reserved identity');
    const changed: Payload = {
      ...request,
      payload: { ...request.payload, source: kitchenSource + ' Changed.' },
    };
    await expect(
      brokerRequest(
        socket,
        '/claim',
        { ...first, id: reserved.id, request: changed },
        testSignal(),
      ),
    ).rejects.toMatchObject({ code: 'MISMATCH' });
    const duplicate = await Promise.allSettled(
      [1, 2].map(() =>
        brokerRequest(socket, '/claim', { ...first, id: reserved.id }, testSignal()),
      ),
    );
    expect(duplicate.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(calls).toBe(1);
    expect(await funded(reserved.id)).toMatchObject({
      state: 'ACCOUNTED',
      reserved: '240000',
      actual_cost: '220',
      approval_digest: approval.digest,
    });
    for (let i = 2; i <= 4; i++) {
      const req = input(owner.scope, 'owner verification ' + i);
      const row = await brokerRequest(socket, '/reserve', req, testSignal());
      if (!('id' in row)) throw Error('Expected reservation');
      await brokerRequest(socket, '/claim', { ...req, id: row.id }, testSignal());
    }
    const replaced = await login('owner', 'REPLACE');
    await operator.query('UPDATE fg_workspace SET generation=generation+1 WHERE id=$1', [
      owner.scope.workspace,
    ]);
    const replacedWorkspace = await login('owner', 'REPLACE');
    const restarted = createInferenceLedger(brokerDb, witness, {
      kind: 'estimated-risk',
      approval,
    });
    await expect(
      restarted.reserve(replaced.scope, sha('invalid generation'), wire),
    ).rejects.toMatchObject({ code: 'ACCESS' });
    await expect(
      restarted.reserve(replacedWorkspace.scope, sha('no reset'), wire),
    ).rejects.toMatchObject({ code: 'QUOTA' });
    await expect(admin.releaseRisk('friend-1', 'RELAY', 1, 'independent-review')).rejects.toThrow(
      'Protected group',
    );
    await admin.releaseRisk('relay-1', 'RELAY', 2, 'independent-review');
    await expect(
      restarted.reserve(replacedWorkspace.scope, sha('still exhausted'), wire),
    ).rejects.toMatchObject({ code: 'QUOTA' });
    const req = input(relay.scope, 'relay release');
    const row = await brokerRequest(socket, '/reserve', req, testSignal());
    if (!('id' in row)) throw Error('Expected reservation');
    await brokerRequest(socket, '/claim', { ...req, id: row.id }, testSignal());
    expect((await admin.inspect()).expenditure).toMatchObject({
      debited_dispatches: 5,
      debited_microusd: '1200000',
    });
    expect(calls).toBe(5);
  } finally {
    await closeBroker(server, socket);
  }
}, 30_000);

test.each(['over-reservation', 'unknown-usage', 'settlement-outage'] as const)(
  '%s suspends or leaves an irrevocable fence and cannot dispatch again',
  async (scenario) => {
    const { scope } = await login('owner');
    const socket = join(root, 'a.sock');
    const failing = controlPool(fixture.broker.href);
    const active =
      scenario === 'settlement-outage'
        ? createInferenceLedger(failing, witness, { kind: 'estimated-risk', approval })
        : ledger;
    let calls = 0;
    const broker = await listenBroker(
      socket,
      active,
      liveTransport(async () => {
        calls++;
        if (scenario === 'settlement-outage') await failing.end();
        if (scenario === 'over-reservation') return response(evidenceRaw, 250000, 100);
        if (scenario === 'unknown-usage') return { ...response(), usage: undefined };
        return response();
      }),
    );
    try {
      const req = input(scope, scenario);
      const row = await brokerRequest(socket, '/reserve', req, testSignal());
      if (!('id' in row)) throw Error('Expected reservation');
      await expect(
        brokerRequest(socket, '/claim', { ...req, id: row.id }, testSignal()),
      ).rejects.toMatchObject({ code: 'UNKNOWN' });
      const prior = await funded(row.id);
      expect(prior).toMatchObject({
        reserved: '240000',
        state: scenario === 'settlement-outage' ? 'SENDING' : 'UNCERTAIN',
        actual_cost: null,
      });
      const saved = await admin.inspect();
      if (scenario === 'over-reservation')
        expect(saved.attempts[0]?.provider_usage).toMatchObject({
          inputTokens: 250000,
          standardInputOutputEstimateMicroUsd: '275550',
          requestId: 'offline-governed-call',
        });
      if (scenario === 'unknown-usage')
        expect(saved.attempts[0]?.provider_usage).toMatchObject({ inputTokens: null });
      if (scenario !== 'settlement-outage') expect(saved.policy.suspended).toBe(true);
      else
        expect(saved.attempts[0]).toMatchObject({
          usage_source: 'UNSETTLED_EXTERNAL_WITNESS',
          provider_usage: { inputTokens: 100 },
        });
      await expect(ledger.claim(row.id, scope, req.intent, wire)).rejects.toMatchObject({
        code: scenario === 'settlement-outage' ? 'PREVIOUS' : 'CLOSED',
      });
      expect(calls).toBe(1);
    } finally {
      await closeBroker(broker, socket);
      if (scenario !== 'settlement-outage') await failing.end();
    }
  },
);

test('governed hosted HTTP preserves grounded extraction and V2, caches honestly and continues deterministically', async () => {
  const owner = await login('owner');
  const socket = join(root, 'web.sock');
  const registry = await openWorkspaceRegistry(
    control,
    fixture.credentials,
    fixture.control.runtime,
    3,
  );
  let calls = 0;
  const broker = await listenBroker(
    socket,
    ledger,
    liveTransport(async (command) => {
      calls++;
      if (command.input.inferenceConfig?.maxTokens === 2048) return response();
      const input = JSON.parse(command.input.messages![0]!.content![0]!.text!) as NarrativeInput;
      return response(fixtureNarrativeOrdering(input));
    }),
  );
  const app = createApp(undefined, () => {}, {
    control,
    registry,
    origin,
    cursorKey: newToken(),
    inference: hostedInference(socket, true, true, 'BEDROCK'),
  }).listen(0, '127.0.0.1');
  try {
    await once(app, 'listening');
    const url = 'http://127.0.0.1:' + (app.address() as { port: number }).port + '/api/';
    const post = async (path: string, body: unknown) =>
      fetch(url + path, { method: 'POST', headers: owner.headers, body: JSON.stringify(body) });
    expect(await (await fetch(url + 'portfolio', { headers: owner.headers })).json()).toMatchObject(
      { extractionMode: 'BEDROCK' },
    );
    const e = await post('evidence/extract', sourceRequest);
    expect(e.status).toBe(201);
    expect(await e.json()).toMatchObject({
      evidence: {
        status: 'PENDING_REVIEW',
        extraction: {
          metadata: {
            origin: 'BEDROCK',
            outcome: 'EXTRACTED',
            configuredProfile: profile,
            transport: { preflightMethod: 'approved-risk-envelope', preflightTokens: null },
          },
        },
      },
    });
    const p = (await (await fetch(url + 'portfolio', { headers: owner.headers })).json()) as {
      snapshot: { obligations: { id: string; outstandingAmountCents: number }[] };
    };
    expect(p.snapshot.obligations.find((x) => x.id === 'bill-a')?.outstandingAmountCents).toBe(
      800000,
    );
    const save = async () =>
      (await (await post('decisions/evaluate', transfer)).json()) as {
        id: string;
        snapshotVersion: number;
      };
    const d = await save();
    const explain = (d: { id: string; snapshotVersion: number }) =>
      post('decisions/' + d.id + '/intelligence/narrative', {
        mode: 'EXPLAIN',
        expectedSnapshotVersion: d.snapshotVersion,
      });
    expect(await (await explain(d)).json()).toMatchObject({ origin: 'BEDROCK' });
    expect(await (await explain(d)).json()).toMatchObject({ origin: 'BEDROCK', cache: 'REUSED' });
    for (let i = 0; i < 2; i++)
      expect(await (await explain(await save())).json()).toMatchObject({ origin: 'BEDROCK' });
    expect(await (await explain(await save())).json()).toMatchObject({
      origin: 'DETERMINISTIC',
      fallbackReason: 'PROVIDER_QUOTA',
    });
    const { expectedProvider, ...manual } = sourceRequest;
    expect(expectedProvider).toBe('BEDROCK');
    expect(
      (
        await post('evidence', {
          ...manual,
          expectedSnapshotVersion: 2,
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
        })
      ).status,
    ).toBe(201);
    expect(calls).toBe(4);
  } finally {
    await new Promise<void>((done) => app.close(() => done()));
    await closeBroker(broker, socket);
    await registry.close();
  }
}, 30_000);

test('settlement remains accounted after a concurrent financial revision makes live extraction stale', async () => {
  const owner = await login('owner');
  const registry = await openWorkspaceRegistry(
    control,
    fixture.credentials,
    fixture.control.runtime,
    3,
  );
  const workspace = (await control.registry()).find((row) => row.id === owner.scope.workspace)!;
  const services = registry.forWorkspace(workspace);
  const socket = join(root, 'stale.sock');
  let unblock!: () => void;
  let observed!: () => void;
  const entered = new Promise<void>((resolve) => {
    observed = resolve;
  });
  const pause = new Promise<void>((resolve) => {
    unblock = resolve;
  });
  const broker = await listenBroker(
    socket,
    ledger,
    liveTransport(async () => {
      observed();
      await pause;
      return response();
    }),
  );
  const extraction = services.extract(
    sourceRequest,
    hostedInference(socket, true, false, 'BEDROCK').providers(owner.scope).extract,
  );
  const outcome = extraction.catch((error: unknown) => error);
  try {
    await Promise.race([
      entered,
      outcome.then(() => {
        throw new Error('Extraction failed before dispatch');
      }),
    ]);
    await services.submit({
      expectedSnapshotVersion: 1,
      sourceType: 'MANUAL_NOTE',
      sourceReference: 'Concurrent update',
      originalText: 'Synthetic manual note',
      observedAt: sourceRequest.observedAt,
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
    });
  } finally {
    unblock();
    await outcome;
    await closeBroker(broker, socket);
    await registry.close();
  }
  expect(await outcome).toMatchObject({ code: 'STALE_SNAPSHOT' });
  expect((await admin.inspect()).attempts).toMatchObject([
    { state: 'ACCOUNTED', reserved: '240000' },
  ]);
}, 30_000);

test('the production release verifier accepts the real deterministic hosted API and storage admission', async () => {
  const { verifyRelease } = await import(
    new URL('../../../deploy/production/bin/accept-release.mjs', import.meta.url).href
  );
  const { writeFile } = await import('node:fs/promises');
  const { storageGuard } = await import('../src/operations/guards.js');
  const admission = join(root, 'admission.json');
  await writeFile(admission, JSON.stringify({ allow: true, at: Date.now() }));
  const issued = await invitations.change({
    operation: 'ISSUE',
    slot: 'owner',
    expires: deadline,
    operator: 'offline-verifier',
    reason: 'Deterministic release acceptance regression',
  });
  const registry = await openWorkspaceRegistry(
    control,
    fixture.credentials,
    fixture.control.runtime,
    3,
    undefined,
    undefined,
    undefined,
    storageGuard(admission),
  );
  const app = createApp(undefined, () => {}, {
    control,
    registry,
    origin,
    cursorKey: newToken(),
  }).listen(0, '127.0.0.1');
  try {
    await once(app, 'listening');
    const api = 'http://127.0.0.1:' + (app.address() as { port: number }).port;
    // TLS and static asset serving are exercised separately in the ARM64 proxy rehearsal.
    const routed = async (url: string, init: RequestInit) => {
      const target = new URL(url);
      if (target.protocol === 'http:') return Response.redirect(origin + '/', 308);
      if (target.pathname === '/')
        return new Response('<script type="module" src="/assets/compiled-abc.js"></script>');
      if (target.pathname === '/assets/compiled-abc.js')
        return new Response('compiled'.repeat(200), {
          headers: { 'Content-Type': 'text/javascript' },
        });
      return fetch(api + target.pathname, init);
    };
    await expect(
      verifyRelease('offline.invalid', () => issued!.code, routed),
    ).resolves.toBeUndefined();
  } finally {
    await new Promise<void>((done) => app.close(() => done()));
    await registry.close();
  }
}, 30_000);

function successor(deploymentId = randomUUID()) {
  return riskApproval({
    ...approval.data,
    deploymentId,
    continuationOf: approval.data.deploymentId,
  });
}

async function continueUnused(next = successor()) {
  await admin.suspend('OPERATOR_SUSPENSION');
  await admin.continueRisk(next);
  return next;
}

async function operatingMigration() {
  return readFile(
    new URL(
      '../prisma/control/migrations/202612170005_inference_windows/migration.sql',
      import.meta.url,
    ),
    'utf8',
  );
}

async function restorePreWindowDefinition() {
  const legacy = await readFile(
    new URL(
      '../prisma/control/migrations/202612120003_live_risk_governance/migration.sql',
      import.meta.url,
    ),
    'utf8',
  );
  const envelope = legacy.match(/ADD CONSTRAINT governed_envelope CHECK \([\s\S]*?\n {2}\);/)?.[0];
  if (!envelope) throw new Error('Missing historical envelope');
  await operator.query(`
    DROP TRIGGER fg_operating_allocation_immutable ON fg_inference.deployment;
    DROP INDEX fg_inference.fg_one_live_operating_window, fg_inference.fg_one_operating_successor;
    ALTER TABLE fg_inference.deployment DROP CONSTRAINT governed_envelope,
      DROP CONSTRAINT deployment_operating_window,
      DROP CONSTRAINT deployment_pkey, DROP CONSTRAINT deployment_singleton_key,
      DROP COLUMN operating_sequence, DROP COLUMN operating_kind, DROP COLUMN operating_grants,
      ALTER COLUMN singleton SET NOT NULL, ADD PRIMARY KEY(singleton),
      ADD CONSTRAINT deployment_continuation_check CHECK (
        (singleton AND predecessor_id IS NULL) OR
        (NOT singleton AND predecessor_id IS NOT NULL AND predecessor_id <> id
          AND policy = 'mvp-estimated-risk-v1' AND eligible_dispatches = 4));
    ALTER TABLE fg_inference.deployment ${envelope}
  `);
}

test('the continuation migration preserves an existing suspended singleton and its audit', async () => {
  await admin.suspend('OPERATOR_SUSPENSION');
  const before = await admin.inspect();
  const events = (await operator.query('SELECT * FROM fg_inference.event ORDER BY id')).rows;
  await restorePreWindowDefinition();
  // Reproduce the deployed schema for this disposable fixture, with the original row already stored.
  await operator.query(`
    DROP TRIGGER fg_deployment_no_delete ON fg_inference.deployment;
    ALTER TABLE fg_inference.deployment DROP CONSTRAINT deployment_continuation_check,
      DROP COLUMN predecessor_id, ADD CONSTRAINT deployment_singleton_check CHECK (singleton);
  `);
  const migration = await readFile(
    new URL(
      '../prisma/control/migrations/202612160004_inference_continuation/migration.sql',
      import.meta.url,
    ),
    'utf8',
  );
  await operator.query(migration);
  await operator.query(await operatingMigration());
  expect(await admin.inspect()).toEqual(before);
  expect((await operator.query('SELECT * FROM fg_inference.event ORDER BY id')).rows).toEqual(
    events,
  );
  await admin.continueRisk(successor());
  expect((await admin.inspect()).policy.predecessor_id).toBe(approval.data.deploymentId);
});

test('zero-dispatch continuation spends at most four owner slots under real PostgreSQL and offline transport', async () => {
  const owner = await login('owner');
  const relay = await login('relay-1');
  const old = (await admin.inspect()).policy;
  const next = await continueUnused();
  const active = createInferenceLedger(brokerDb, witness, {
    kind: 'estimated-risk',
    approval: next,
  });
  await expect(verifyLiveStartup(brokerDb, witness, approval)).rejects.toThrow('do not match');
  await verifyLiveStartup(brokerDb, witness, next);
  const socket = join(root, 'continuation.sock');
  let calls = 0;
  const server = await listenBroker(
    socket,
    active,
    liveTransport(async () => {
      calls++;
      return response();
    }),
  );
  try {
    await expect(ledger.reserve(owner.scope, sha('old'), wire)).rejects.toMatchObject({
      code: 'BOUND',
    });
    await expect(active.reserve(relay.scope, sha('held Relay'), wire)).rejects.toMatchObject({
      code: 'QUOTA',
    });
    for (let index = 0; index < 4; index++) {
      const req = input(owner.scope, 'continuation slot ' + index);
      const result = await brokerRequest(socket, '/reserve', req, testSignal());
      if (!('id' in result)) throw Error('Expected reservation');
      await brokerRequest(socket, '/claim', { ...req, id: result.id }, testSignal());
      expect(await funded(result.id)).toMatchObject({ state: 'ACCOUNTED', reserved: '240000' });
      expect(await readFile(join(witness, 'continuation', 'claim-' + result.id), 'utf8')).toBe('');
    }
    expect(calls).toBe(4);
    await expect(active.reserve(owner.scope, sha('fifth call'), wire)).rejects.toMatchObject({
      code: 'QUOTA',
    });
    await expect(admin.releaseRisk('relay-1', 'RELAY', 1, 'held-capacity')).rejects.toThrow(
      'cannot release',
    );
    const inspection = await admin.inspect();
    expect(inspection.policy).toMatchObject({
      id: next.data.deploymentId,
      predecessor_id: old.id,
      dispatch_ceiling: 40,
      monetary_ceiling: '9600000',
      eligible_dispatches: 4,
    });
    expect(inspection.expenditure).toMatchObject({
      debited_dispatches: 4,
      debited_microusd: '960000',
    });
    expect(inspection.unassigned).toEqual([
      { name: 'CONTINGENCY', capacity: 4 },
      { name: 'FRIEND', capacity: 8 },
      { name: 'OWNER_LATER', capacity: 12 },
      { name: 'RELAY', capacity: 12 },
    ]);
    const predecessor = (
      await operator.query('SELECT * FROM fg_inference.deployment WHERE singleton')
    ).rows[0];
    expect(predecessor).toEqual({ ...old, suspended: true });
    await expect(
      operator.query('UPDATE fg_inference.deployment SET suspended=false WHERE singleton'),
    ).rejects.toMatchObject({ code: '23514' });
    await expect(
      operator.query('DELETE FROM fg_inference.deployment WHERE singleton'),
    ).rejects.toMatchObject({ code: '23514' });
    expect(await readFile(join(witness, 'suspended'), 'utf8')).toBe('');
    await admin.suspend('OPERATOR_SUSPENSION');
    expect(await readFile(join(witness, 'continuation', 'suspended'), 'utf8')).toBe('');
  } finally {
    await closeBroker(server, socket);
  }
}, 30_000);

test('continuation requires explicit approval, a compatible grant and exactly the original allowance', async () => {
  await expect(admin.continueRisk(approval)).rejects.toThrow('Explicit predecessor');
  await expect(admin.initializeRisk(successor())).rejects.toThrow('separate continuation');
  await expect(admin.continueRisk(successor())).rejects.toThrow('suspended original');
  await admin.suspend('OPERATOR_SUSPENSION');
  const wrong = riskApproval({ ...successor().data, continuationOf: randomUUID() });
  await expect(admin.continueRisk(wrong)).rejects.toThrow('suspended original');
  await expect(
    createInferenceAdmin(brokerDb, witness).continueRisk(successor()),
  ).rejects.toMatchObject({ code: '42501' });
  await operator.query('UPDATE fg_inference.allowance SET dispatches=5');
  await expect(admin.continueRisk(successor())).rejects.toThrow('original owner allowance');
});

test.each([
  'outstanding',
  'uncertain',
  'orphan-claim',
  'unsettled-witness',
  'missing-suspension',
] as const)('continuation rejects %s without writing its external approval', async (scenario) => {
  if (scenario === 'outstanding' || scenario === 'uncertain') {
    const { scope } = await login('owner');
    const intent = sha(scenario);
    const id = await ledger.reserve(scope, intent, wire);
    if (scenario === 'uncertain') {
      await ledger.claim(id, scope, intent, wire);
      await ledger.settle(id, null);
    }
  }
  await admin.suspend('OPERATOR_SUSPENSION');
  if (scenario === 'orphan-claim') durableMarker(witness, 'claim-' + randomUUID(), '');
  if (scenario === 'unsettled-witness') durableMarker(witness, 'usage-' + randomUUID(), '{}');
  if (scenario === 'missing-suspension') await unlink(join(witness, 'suspended'));
  await expect(admin.continueRisk(successor())).rejects.toThrow(
    /Predecessor accounting|predecessor witness|ENOENT/,
  );
  await expect(readFile(join(root, 'continuation-approval'))).rejects.toMatchObject({
    code: 'ENOENT',
  });
  expect((await admin.inspect()).policy.id).toBe(approval.data.deploymentId);
});

test('only one simultaneous successor can win and a missing or substituted lineage fences dispatch', async () => {
  await admin.suspend('OPERATOR_SUSPENSION');
  const candidates = [successor(), successor()];
  const outcomes = await Promise.allSettled(candidates.map((next) => admin.continueRisk(next)));
  expect(outcomes.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
  const next = candidates[outcomes.findIndex((x) => x.status === 'fulfilled')]!;
  const { scope } = await login('owner');
  const active = createInferenceLedger(brokerDb, witness, {
    kind: 'estimated-risk',
    approval: next,
  });
  await verifyLiveStartup(brokerDb, witness, next);
  const marker = join(root, 'continuation-approval');
  await unlink(marker);
  await expect(verifyLiveStartup(brokerDb, witness, next)).rejects.toThrow();
  durableMarker(root, 'continuation-approval', 'different continuation');
  await expect(
    active.reserve(scope, sha('unsupported witness lineage'), wire),
  ).rejects.toMatchObject({ code: 'CLOSED' });
  expect((await admin.inspect()).policy.suspended).toBe(true);
});

test('restoring the database before continuation cannot reissue capacity or reactivate the predecessor', async () => {
  const { scope } = await login('owner');
  await admin.suspend('OPERATOR_SUSPENSION');
  const old = (await admin.inspect()).policy;
  await admin.continueRisk(successor());
  // Simulate an older control backup in this disposable database, preserving the current witness.
  await operator.query('TRUNCATE fg_inference.deployment CASCADE');
  await operator.query(
    'INSERT INTO fg_inference.deployment SELECT * FROM jsonb_populate_record(NULL::fg_inference.deployment,$1::jsonb)',
    [{ ...old, suspended: false }],
  );
  await expect(ledger.reserve(scope, sha('predecessor restored'), wire)).rejects.toMatchObject({
    code: 'CLOSED',
  });
  await admin.suspend('OPERATOR_SUSPENSION');
  await expect(admin.continueRisk(successor())).rejects.toThrow(
    /suspension|predecessor|already exists/,
  );
  expect((await admin.inspect()).policy).toMatchObject({ id: old.id, suspended: true });
});

test('restoring an older successor database cannot hide a witnessed successor claim', async () => {
  const { scope } = await login('owner');
  const next = await continueUnused();
  const active = createInferenceLedger(brokerDb, witness, {
    kind: 'estimated-risk',
    approval: next,
  });
  const intent = sha('successor before restore');
  const id = await active.reserve(scope, intent, wire);
  await active.claim(id, scope, intent, wire);
  await operator.query('TRUNCATE fg_inference.attempt CASCADE');
  await expect(active.reserve(scope, sha('successor after restore'), wire)).rejects.toMatchObject({
    code: 'CLOSED',
  });
  expect((await admin.inspect()).policy.suspended).toBe(true);
  expect(await readFile(join(witness, 'continuation', 'claim-' + id), 'utf8')).toBe('');
});

test('a migrated uncertain debit is inherited by explicit owner and Relay windows', async () => {
  const owner = await login('owner');
  const relay = await login('relay-1');
  const legacy = await continueUnused(successor('6058ec08-6f99-43bb-8309-e9fd73359e4b'));
  const legacyLedger = createInferenceLedger(brokerDb, witness, {
    kind: 'estimated-risk',
    approval: legacy,
  });
  const legacyIntent = sha('original uncertain extraction');
  const id = await legacyLedger.reserve(owner.scope, legacyIntent, wire);
  await legacyLedger.claim(id, owner.scope, legacyIntent, wire);
  await expect(
    legacyLedger.settle(id, null, {
      evidence: {
        completion: 'RESPONSE',
        requestId: '04b37864-b9c3-408d-850a-981c96783d51',
        usageDigest: '8733bd250970aaf2eb3ee1ab2858b76910ec94d9ea1a0d686c15057849dded3d',
        tier: 'default',
        stopReason: 'end_turn',
        inputTokens: 1089,
        outputTokens: 136,
        totalTokens: 1225,
        cacheReadInputTokens: 0,
        cacheWriteInputTokens: 0,
        cacheDetails: [],
        cacheDetailType: null,
        cacheDetailCount: null,
        unexpectedDimensionCount: 3,
        unexpectedDimensions: [
          { type: 'number', value: 0, dimension: 'cacheReadInputTokenCount' },
          { type: 'number', value: 0, dimension: 'cacheWriteInputTokenCount' },
          { type: 'object', value: null, dimension: 'serverToolUsage' },
        ],
        standardInputOutputEstimateMicroUsd: '1946',
      },
      bounded: null,
    }),
  ).resolves.toBe(false);
  await admin.suspend('OPERATOR_SUSPENSION');
  const prior = (
    await operator.query(
      'SELECT id,suspended,eligible_dispatches FROM fg_inference.deployment ORDER BY singleton DESC',
    )
  ).rows;
  const uncertain = await funded(id);
  expect(uncertain).toMatchObject({ state: 'UNCERTAIN', reserved: '240000' });
  await restorePreWindowDefinition();
  await operator.query(await operatingMigration());
  expect(
    (
      await operator.query(
        'SELECT id,suspended,eligible_dispatches FROM fg_inference.deployment ORDER BY singleton DESC',
      )
    ).rows,
  ).toEqual(prior);
  expect(await funded(id)).toEqual(uncertain);

  const grant = async (slot: string, calls: number) => ({
    ...(
      await operator.query(
        `SELECT g.id, g.generation AS "grantGeneration", w.generation AS "workspaceGeneration"
       FROM fg_grant g JOIN fg_workspace w ON w.id=g.workspace_id WHERE g.slot=$1`,
        [slot],
      )
    ).rows[0],
    calls,
  });
  const ownerWindow = riskApproval({
    ...legacy.data,
    deploymentId: randomUUID(),
    continuationOf: legacy.data.deploymentId,
    window: { kind: 'OWNER', grants: [await grant('owner', 3)] },
  });
  const relayWindow = riskApproval({
    ...ownerWindow.data,
    deploymentId: randomUUID(),
    continuationOf: ownerWindow.data.deploymentId,
    window: {
      kind: 'RELAY',
      acceptanceOf: ownerWindow.data.deploymentId,
      grants: [await grant('relay-1', 2)],
    },
  });
  await expect(admin.openOperatingWindow(riskApproval(legacy.data))).rejects.toThrow('approval');
  await expect(
    admin.openOperatingWindow(
      riskApproval({
        ...relayWindow.data,
        continuationOf: legacy.data.deploymentId,
      }),
    ),
  ).rejects.toThrow('complete owner acceptance');
  const outcomes = await Promise.allSettled([
    admin.openOperatingWindow(ownerWindow),
    admin.openOperatingWindow(ownerWindow),
  ]);
  expect(outcomes.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
  await expect(admin.openOperatingWindow(ownerWindow)).rejects.toThrow('suspended predecessor');
  await expect(admin.openOperatingWindow(relayWindow)).rejects.toThrow('suspended predecessor');

  const active = createInferenceLedger(brokerDb, witness, {
    kind: 'estimated-risk',
    approval: ownerWindow,
  });
  const narrative: Payload = {
    operation: 'NARRATIVE_V2',
    payload: {
      version: 'decision-narrative-v2',
      objective: { ref: 'c1', meaning: 'Synthetic funding' },
      emphasis: [
        {
          ref: 'c1',
          meaning: 'Synthetic gap',
          dependency: null,
          category: 'FUNDING_OUTCOME',
          scope: 'PROPOSAL',
          edges: [],
        },
      ],
      comparison: null,
      review: [],
      donorConstraints: [],
      pendingEvidence: [],
    },
  };
  const parsed = (await import('../src/inference/policy.js')).envelope.parse(narrative);
  await verifyLiveStartup(brokerDb, witness, ownerWindow);
  await expect(active.reserve(relay.scope, sha('not yet approved'), wire)).rejects.toMatchObject({
    code: 'ACCESS',
  });
  await expect(active.reserve(owner.scope, legacyIntent, wire)).rejects.toMatchObject({
    code: 'PREVIOUS',
  });
  const socket = join(root, 'operating-owner.sock');
  let calls = 0;
  const transport = liveTransport(async () => {
    calls++;
    return response();
  });
  const server = await listenBroker(socket, active, transport);
  try {
    for (const [index, payload] of [request, parsed, parsed].entries()) {
      const req = { ...input(owner.scope, 'approved owner case ' + index), request: payload };
      const reservation = await brokerRequest(socket, '/reserve', req, testSignal());
      if (!('id' in reservation)) throw new Error('Expected reservation');
      const reply = await brokerRequest(
        socket,
        '/claim',
        { ...req, id: reservation.id },
        testSignal(),
      );
      expect(reply).toMatchObject({ origin: 'BEDROCK' });
      expect(await funded(reservation.id)).toMatchObject({
        state: 'ACCOUNTED',
        reserved: '240000',
      });
    }
    await expect(
      active.reserve(owner.scope, sha('fourth owner call'), exactCommand(parsed, 'BEDROCK')!),
    ).rejects.toMatchObject({ code: 'QUOTA' });
    expect(calls).toBe(3);
  } finally {
    await closeBroker(server, socket);
  }
  await admin.suspend('OPERATOR_SUSPENSION');
  await admin.verifySuspended();
  await expect(verifyLiveStartup(brokerDb, witness, ownerWindow)).rejects.toThrow();
  await expect(
    admin.openOperatingWindow(
      riskApproval({
        ...relayWindow.data,
        window: { ...relayWindow.data.window!, grants: [await grant('friend-1', 2)] },
      }),
    ),
  ).rejects.toThrow('Named grant');
  await admin.openOperatingWindow(relayWindow);
  await verifyLiveStartup(brokerDb, witness, relayWindow);
  const relayLedger = createInferenceLedger(brokerDb, witness, {
    kind: 'estimated-risk',
    approval: relayWindow,
  });
  await expect(
    relayLedger.reserve(owner.scope, sha('not named for Relay'), wire),
  ).rejects.toMatchObject({ code: 'ACCESS' });
  const relaySocket = join(root, 'operating-relay.sock');
  const relayServer = await listenBroker(relaySocket, relayLedger, transport);
  try {
    for (const index of [1, 2]) {
      const req = input(relay.scope, 'approved relay case ' + index);
      const reservation = await brokerRequest(relaySocket, '/reserve', req, testSignal());
      if (!('id' in reservation)) throw new Error('Expected Relay reservation');
      await brokerRequest(relaySocket, '/claim', { ...req, id: reservation.id }, testSignal());
    }
    await expect(
      relayLedger.reserve(relay.scope, sha('third Relay call'), wire),
    ).rejects.toMatchObject({ code: 'QUOTA' });
    expect(calls).toBe(5);
  } finally {
    await closeBroker(relayServer, relaySocket);
  }
  expect((await admin.inspect()).expenditure).toMatchObject({
    debited_dispatches: 6,
    debited_microusd: '1440000',
  });
  expect(await funded(id)).toEqual(uncertain);
  const parent = join(root, 'operating-windows');
  // Simulate an obsolete database window view against the still-current external lineage.
  const connection = await operator.connect();
  try {
    await connection.query('BEGIN');
    await connection.query('ALTER TABLE fg_inference.attempt DISABLE TRIGGER fg_attempt_no_delete');
    await connection.query('ALTER TABLE fg_inference.event DISABLE TRIGGER fg_event_append_only');
    await connection.query(
      'ALTER TABLE fg_inference.usage_observation DISABLE TRIGGER fg_usage_append_only',
    );
    await connection.query(
      'ALTER TABLE fg_inference.deployment DISABLE TRIGGER fg_deployment_no_delete',
    );
    await connection.query(
      'DELETE FROM fg_inference.event WHERE attempt_id IN (SELECT id FROM fg_inference.attempt WHERE deployment_id=$1)',
      [relayWindow.data.deploymentId],
    );
    await connection.query(
      'DELETE FROM fg_inference.usage_observation WHERE attempt_id IN (SELECT id FROM fg_inference.attempt WHERE deployment_id=$1)',
      [relayWindow.data.deploymentId],
    );
    await connection.query('DELETE FROM fg_inference.attempt WHERE deployment_id=$1', [
      relayWindow.data.deploymentId,
    ]);
    await connection.query('DELETE FROM fg_inference.deployment WHERE id=$1', [
      relayWindow.data.deploymentId,
    ]);
    const { deployment, verifyOperatingHistory } = await import('../src/inference/ledger.js');
    await expect(
      verifyOperatingHistory(connection, witness, await deployment(connection), true),
    ).rejects.toThrow('does not match');
  } finally {
    await connection.query('ROLLBACK');
    connection.release();
  }
  await admin.suspend('OPERATOR_SUSPENSION');
  await admin.verifySuspended();
  const interrupted = riskApproval({
    ...relayWindow.data,
    deploymentId: randomUUID(),
    continuationOf: relayWindow.data.deploymentId,
  });
  await admin.openOperatingWindow(interrupted);
  const interruptedLedger = createInferenceLedger(brokerDb, witness, {
    kind: 'estimated-risk',
    approval: interrupted,
  });
  const interruptedIntent = sha('claimed before worker interruption');
  const interruptedId = await interruptedLedger.reserve(relay.scope, interruptedIntent, wire);
  await interruptedLedger.claim(interruptedId, relay.scope, interruptedIntent, wire);
  await admin.suspend('OPERATOR_SUSPENSION');
  const kill = vi.spyOn(process, 'kill').mockImplementationOnce(() => {
    throw Object.assign(new Error('Fixture worker is gone'), { code: 'ESRCH' });
  });
  try {
    await admin.recoverDead(interruptedId);
  } finally {
    kill.mockRestore();
  }
  expect(await funded(interruptedId)).toMatchObject({ state: 'UNCERTAIN', reserved: '240000' });
  const continued = riskApproval({
    ...interrupted.data,
    deploymentId: randomUUID(),
    continuationOf: interrupted.data.deploymentId,
  });
  await admin.openOperatingWindow(continued);
  await verifyLiveStartup(brokerDb, witness, continued);
  expect((await admin.inspect()).expenditure).toMatchObject({
    debited_dispatches: 7,
    debited_microusd: '1680000',
  });
  await unlink(join(parent, '4.json'));
  await expect(verifyLiveStartup(brokerDb, witness, continued)).rejects.toThrow();
}, 30_000);

test('FRIEND migration retains history and enforces named grants, lifetime debits and owner acceptance', async () => {
  await fixture.add('friend-2');
  await fixture.add('friend-3');
  await fixture.add('friend-4');
  const owner = await login('owner');
  const relay = await login('relay-1');
  const friends = [await login('friend-1'), await login('friend-2'), await login('friend-3')];
  const unnamed = await login('friend-4');
  const grant = async (slot: string, calls: number) => ({
    ...(
      await operator.query<{ id: string; grantGeneration: number; workspaceGeneration: number }>(
        `SELECT g.id, g.generation AS "grantGeneration", w.generation AS "workspaceGeneration"
        FROM fg_grant g JOIN fg_workspace w ON w.id=g.workspace_id WHERE g.slot=$1`,
        [slot],
      )
    ).rows[0]!,
    calls,
  });
  const grants = await Promise.all([
    grant('friend-1', 3),
    grant('friend-2', 3),
    grant('friend-3', 2),
  ]);
  const legacy = await continueUnused();
  const legacyLedger = createInferenceLedger(brokerDb, witness, {
    kind: 'estimated-risk',
    approval: legacy,
  });
  const historical = sha('historical uncertain debit');
  const historicalId = await legacyLedger.reserve(owner.scope, historical, wire);
  await legacyLedger.claim(historicalId, owner.scope, historical, wire);
  await expect(legacyLedger.settle(historicalId, null)).resolves.toBe(false);
  await admin.suspend('OPERATOR_SUSPENSION');

  // Recreate the installed pre-FRIEND schema in a disposable fixture only.
  await restorePreWindowDefinition();
  await operator.query(await operatingMigration());
  const ownerWindow = riskApproval({
    ...legacy.data,
    deploymentId: randomUUID(),
    continuationOf: legacy.data.deploymentId,
    window: { kind: 'OWNER', grants: [await grant('owner', 3)] },
  });
  const friendApproval = (
    predecessor: string,
    allocation: (typeof grants)[number][] = grants,
    acceptanceOf = ownerWindow.data.deploymentId,
  ) =>
    riskApproval({
      ...legacy.data,
      deploymentId: randomUUID(),
      continuationOf: predecessor,
      window: { kind: 'FRIEND', acceptanceOf, grants: allocation },
    });
  await expect(admin.openOperatingWindow(friendApproval(legacy.data.deploymentId))).rejects.toThrow(
    'complete owner acceptance',
  );
  await admin.openOperatingWindow(ownerWindow);
  const active = createInferenceLedger(brokerDb, witness, {
    kind: 'estimated-risk',
    approval: ownerWindow,
  });
  const narrative: Payload = {
    operation: 'NARRATIVE_V2',
    payload: {
      version: 'decision-narrative-v2',
      objective: { ref: 'c1', meaning: 'Synthetic funding' },
      emphasis: [
        {
          ref: 'c1',
          meaning: 'Synthetic gap',
          dependency: null,
          category: 'FUNDING_OUTCOME',
          scope: 'PROPOSAL',
          edges: [],
        },
      ],
      comparison: null,
      review: [],
      donorConstraints: [],
      pendingEvidence: [],
    },
  };
  // All provider responses are local fixtures; no SDK network transport or credentials.
  const transport = liveTransport(async () => response());
  async function account(
    target: typeof ledger,
    scope: typeof owner.scope,
    label: string,
    payload: Payload = request,
  ) {
    const command = exactCommand(payload, 'BEDROCK')!;
    const intent = sha(label);
    const id = await target.reserve(scope, intent, command);
    await target.claim(id, scope, intent, command);
    const result = await transport.execute(payload, command, testSignal());
    await expect(target.settle(id, null, result.observation)).resolves.toBe(true);
    return id;
  }
  for (const [index, payload] of [request, narrative, narrative].entries())
    await account(active, owner.scope, 'accepted owner ' + index, payload);
  await admin.suspend('OPERATOR_SUSPENSION');
  const relayWindow = riskApproval({
    ...ownerWindow.data,
    deploymentId: randomUUID(),
    continuationOf: ownerWindow.data.deploymentId,
    window: {
      kind: 'RELAY',
      acceptanceOf: ownerWindow.data.deploymentId,
      grants: [await grant('relay-1', 2)],
    },
  });
  await admin.openOperatingWindow(relayWindow);
  const relayLedger = createInferenceLedger(brokerDb, witness, {
    kind: 'estimated-risk',
    approval: relayWindow,
  });
  await account(relayLedger, relay.scope, 'prior Relay extraction');
  await account(relayLedger, relay.scope, 'prior Relay narrative', narrative);
  await admin.suspend('OPERATOR_SUSPENSION');

  const before = await admin.inspect();
  const history = () => operator.query('SELECT * FROM fg_inference.event ORDER BY id');
  const usage = () =>
    operator.query('SELECT * FROM fg_inference.usage_observation ORDER BY attempt_id');
  const eventsBefore = (await history()).rows;
  const usageBefore = (await usage()).rows;
  const migration = await readFile(
    new URL(
      '../prisma/control/migrations/202612180006_friend_windows/migration.sql',
      import.meta.url,
    ),
    'utf8',
  );
  await operator.query(migration);
  expect(await admin.inspect()).toEqual(before);
  expect((await history()).rows).toEqual(eventsBefore);
  expect((await usage()).rows).toEqual(usageBefore);
  await admin.verifySuspended();

  const prior = relayWindow.data.deploymentId;
  await expect(admin.openOperatingWindow(friendApproval(prior, grants, prior))).rejects.toThrow(
    'complete owner acceptance',
  );
  await expect(
    admin.openOperatingWindow(friendApproval(prior, [await grant('relay-1', 1)])),
  ).rejects.toThrow('Named grant');
  await expect(
    admin.openOperatingWindow(friendApproval(prior, [{ ...grants[0]!, grantGeneration: 2 }])),
  ).rejects.toThrow('Named grant');
  await expect(
    admin.openOperatingWindow(friendApproval(prior, [{ ...grants[0]!, workspaceGeneration: 2 }])),
  ).rejects.toThrow('Named grant');
  const first = friendApproval(prior);
  await admin.openOperatingWindow(first);
  await verifyLiveStartup(brokerDb, witness, first);
  const firstLedger = createInferenceLedger(brokerDb, witness, {
    kind: 'estimated-risk',
    approval: first,
  });
  for (const person of [owner, relay, unnamed])
    await expect(
      firstLedger.reserve(person.scope, sha('not authorized'), wire),
    ).rejects.toMatchObject({ code: 'ACCESS' });
  const cancelled = await firstLedger.reserve(friends[0]!.scope, sha('never sent'), wire);
  await admin.cancel(cancelled);
  for (const index of [1, 2, 3])
    await account(firstLedger, friends[0]!.scope, 'friend one ' + index);
  await expect(
    firstLedger.reserve(friends[0]!.scope, sha('fourth call'), wire),
  ).rejects.toMatchObject({ code: 'QUOTA' });
  await expect(admin.openOperatingWindow(friendApproval(first.data.deploymentId))).rejects.toThrow(
    'suspended predecessor',
  );
  await admin.suspend('OPERATOR_SUSPENSION');

  // The first window used three calls, including no debit for the cancelled reservation.
  // A fresh approval cannot restore those three calls or consume Relay / other capacity.
  await expect(
    admin.openOperatingWindow(
      friendApproval(first.data.deploymentId, [{ ...grants[1]!, calls: 4 }, grants[2]!]),
    ),
  ).rejects.toThrow('remaining aggregate allocation');
  const second = friendApproval(first.data.deploymentId, [grants[1]!, grants[2]!]);
  await admin.openOperatingWindow(second);
  const secondLedger = createInferenceLedger(brokerDb, witness, {
    kind: 'estimated-risk',
    approval: second,
  });
  await verifyLiveStartup(brokerDb, witness, second);
  await expect(
    secondLedger.reserve(friends[0]!.scope, sha('not named in successor'), wire),
  ).rejects.toMatchObject({ code: 'ACCESS' });
  for (const index of [1, 2, 3])
    await account(secondLedger, friends[1]!.scope, 'friend two ' + index);
  await expect(
    secondLedger.reserve(friends[1]!.scope, sha('fourth call'), wire),
  ).rejects.toMatchObject({ code: 'QUOTA' });
  await account(secondLedger, friends[2]!.scope, 'friend three one');
  const intent = sha('friend three uncertain');
  const uncertainId = await secondLedger.reserve(friends[2]!.scope, intent, wire);
  await secondLedger.claim(uncertainId, friends[2]!.scope, intent, wire);
  await expect(secondLedger.settle(uncertainId, null)).resolves.toBe(false);
  await admin.suspend('OPERATOR_SUSPENSION');
  await admin.verifySuspended();
  await expect(
    admin.openOperatingWindow(
      friendApproval(second.data.deploymentId, [{ ...grants[2]!, calls: 1 }]),
    ),
  ).rejects.toThrow('remaining aggregate allocation');
  const final = await admin.inspect();
  expect(final.unassigned).toEqual(before.unassigned);
  expect(final.allowances).toEqual(before.allowances);
  expect(final.expenditure).toMatchObject({
    debited_dispatches: 14,
    debited_microusd: '3360000',
  });
  expect(await funded(historicalId)).toMatchObject({ state: 'UNCERTAIN', reserved: '240000' });
  expect(await funded(uncertainId)).toMatchObject({ state: 'UNCERTAIN', reserved: '240000' });

  // The remaining ten Relay calls remain independently available.
  const relayNext = riskApproval({
    ...relayWindow.data,
    deploymentId: randomUUID(),
    continuationOf: second.data.deploymentId,
    window: {
      kind: 'RELAY',
      acceptanceOf: ownerWindow.data.deploymentId,
      grants: [await grant('relay-1', 10)],
    },
  });
  await admin.openOperatingWindow(relayNext);
  await verifyLiveStartup(brokerDb, witness, relayNext);
  await admin.suspend('OPERATOR_SUSPENSION');
  await admin.verifySuspended();
}, 60_000);

test('EXTERNAL migration preserves debits and admits six separately limited reviewers in one window', async () => {
  for (const slot of ['friend-2', 'friend-3', 'relay-2', 'relay-3', 'relay-4'])
    await fixture.add(slot);
  const owner = await login('owner');
  const previousRelay = await login('relay-1');
  const plan = [
    ['friend-1', 'FRIEND', 3],
    ['friend-2', 'FRIEND', 3],
    ['friend-3', 'FRIEND', 2],
    ['relay-2', 'RELAY', 4],
    ['relay-3', 'RELAY', 3],
    ['relay-4', 'RELAY', 3],
  ] as const;
  const grant = async (slot: string, calls: number) => ({
    ...(
      await operator.query<{ id: string; grantGeneration: number; workspaceGeneration: number }>(
        `SELECT g.id,g.generation AS "grantGeneration",w.generation AS "workspaceGeneration"
       FROM fg_grant g JOIN fg_workspace w ON g.workspace_id=w.id WHERE g.slot=$1`,
        [slot],
      )
    ).rows[0]!,
    calls,
  });
  const reviewers: {
    session: Awaited<ReturnType<typeof login>>;
    allocation: Awaited<ReturnType<typeof grant>> & { accessGroup: 'FRIEND' | 'RELAY' };
  }[] = [];
  for (const [slot, accessGroup, calls] of plan)
    reviewers.push({
      session: await login(slot),
      allocation: { ...(await grant(slot, calls)), accessGroup },
    });
  const grants = reviewers.map((reviewer) => reviewer.allocation);
  const legacy = await continueUnused();
  const historical = createInferenceLedger(brokerDb, witness, {
    kind: 'estimated-risk',
    approval: legacy,
  });
  const intent = sha('retained original uncertainty');
  const historicalId = await historical.reserve(owner.scope, intent, wire);
  await historical.claim(historicalId, owner.scope, intent, wire);
  await expect(historical.settle(historicalId, null)).resolves.toBe(false);
  await admin.suspend('OPERATOR_SUSPENSION');

  await restorePreWindowDefinition();
  await operator.query(await operatingMigration());
  await operator.query(
    await readFile(
      new URL(
        '../prisma/control/migrations/202612180006_friend_windows/migration.sql',
        import.meta.url,
      ),
      'utf8',
    ),
  );
  const ownerWindow = riskApproval({
    ...legacy.data,
    deploymentId: randomUUID(),
    continuationOf: legacy.data.deploymentId,
    window: { kind: 'OWNER', grants: [await grant('owner', 3)] },
  });
  const narrative: Payload = {
    operation: 'NARRATIVE_V2',
    payload: {
      version: 'decision-narrative-v2',
      objective: { ref: 'c1', meaning: 'Synthetic funding' },
      emphasis: [
        {
          ref: 'c1',
          meaning: 'Synthetic gap',
          dependency: null,
          category: 'FUNDING_OUTCOME',
          scope: 'PROPOSAL',
          edges: [],
        },
      ],
      comparison: null,
      review: [],
      donorConstraints: [],
      pendingEvidence: [],
    },
  };
  const transport = liveTransport(async () => response());
  const openLedger = (approved: ReturnType<typeof riskApproval>) =>
    createInferenceLedger(brokerDb, witness, { kind: 'estimated-risk', approval: approved });
  async function account(
    target: typeof ledger,
    scope: typeof owner.scope,
    label: string,
    payload: Payload = request,
  ) {
    const command = exactCommand(payload, 'BEDROCK')!;
    const hash = sha(label);
    const id = await target.reserve(scope, hash, command);
    await target.claim(id, scope, hash, command);
    const result = await transport.execute(payload, command, testSignal());
    await expect(target.settle(id, null, result.observation)).resolves.toBe(true);
  }
  await admin.openOperatingWindow(ownerWindow);
  const ownerLedger = openLedger(ownerWindow);
  for (const [index, payload] of [request, narrative, narrative].entries())
    await account(ownerLedger, owner.scope, 'accepted owner ' + index, payload);
  await admin.suspend('OPERATOR_SUSPENSION');
  const priorRelay = riskApproval({
    ...legacy.data,
    deploymentId: randomUUID(),
    continuationOf: ownerWindow.data.deploymentId,
    window: {
      kind: 'RELAY',
      acceptanceOf: ownerWindow.data.deploymentId,
      grants: [await grant('relay-1', 2)],
    },
  });
  await admin.openOperatingWindow(priorRelay);
  const relayLedger = openLedger(priorRelay);
  await account(relayLedger, previousRelay.scope, 'previous relay extraction');
  await account(relayLedger, previousRelay.scope, 'previous relay narrative', narrative);
  await admin.suspend('OPERATOR_SUSPENSION');
  const before = await admin.inspect();
  const historicalRows = async () =>
    Promise.all([
      operator.query('SELECT * FROM fg_inference.deployment ORDER BY id'),
      operator.query('SELECT * FROM fg_inference.attempt ORDER BY id'),
      operator.query('SELECT * FROM fg_inference.event ORDER BY id'),
      operator.query('SELECT * FROM fg_inference.usage_observation ORDER BY attempt_id'),
      operator.query('SELECT * FROM fg_inference.bucket ORDER BY name'),
      operator.query('SELECT * FROM fg_inference.allowance ORDER BY grant_id'),
    ]).then((results) => results.map((result) => result.rows));
  const rows = await historicalRows();
  await operator.query(
    await readFile(
      new URL(
        '../prisma/control/migrations/202612180007_external_windows/migration.sql',
        import.meta.url,
      ),
      'utf8',
    ),
  );
  expect(await historicalRows()).toEqual(rows);
  expect(await admin.inspect()).toEqual(before);
  await admin.verifySuspended();

  const propose = (
    predecessor: string,
    allocation = grants,
    acceptanceOf = ownerWindow.data.deploymentId,
  ) =>
    riskApproval({
      ...legacy.data,
      deploymentId: randomUUID(),
      continuationOf: predecessor,
      window: { kind: 'EXTERNAL', acceptanceOf, grants: allocation },
    });
  const predecessor = priorRelay.data.deploymentId;
  // Two earlier Relay debits remain charged; the group cannot borrow unused budgets.
  await expect(
    admin.openOperatingWindow(
      propose(predecessor, [...grants.slice(0, 5), { ...grants[5]!, calls: 4 }]),
    ),
  ).rejects.toThrow('remaining aggregate allocation');
  await expect(
    admin.openOperatingWindow(propose(predecessor, grants, predecessor)),
  ).rejects.toThrow('complete owner acceptance');
  await expect(
    admin.openOperatingWindow(
      propose(predecessor, [
        { ...grants[0]!, accessGroup: 'RELAY' as const, calls: 1 },
        ...grants.slice(1, 5),
        { ...grants[5]!, calls: 2 },
      ]),
    ),
  ).rejects.toThrow('Named grant');
  await expect(
    admin.openOperatingWindow(
      propose(predecessor, [{ ...grants[0]!, grantGeneration: 2 }, ...grants.slice(1)]),
    ),
  ).rejects.toThrow('Named grant');

  const external = propose(predecessor);
  await admin.openOperatingWindow(external);
  await verifyLiveStartup(brokerDb, witness, external);
  const active = openLedger(external);
  for (const person of [owner, previousRelay]) {
    await expect(
      active.reserve(person.scope, sha('unauthorized ' + person.scope.grant), wire),
    ).rejects.toMatchObject({ code: 'ACCESS' });
  }
  // Interleave groups; one in-flight request at a time remains the existing design.
  const order = [0, 3, 1, 4, 2, 5];
  for (const index of order) {
    const reviewer = reviewers[index]!;
    await account(active, reviewer.session.scope, 'external first ' + index);
  }
  for (const index of [0, 1, 2, 3, 4, 5]) {
    const reviewer = reviewers[index]!;
    for (let call = 1; call < reviewer.allocation.calls; call++)
      await account(active, reviewer.session.scope, 'external ' + index + ' ' + call);
    await expect(
      active.reserve(reviewer.session.scope, sha('spent ' + index), wire),
    ).rejects.toMatchObject({ code: 'QUOTA' });
  }
  // Changing an otherwise valid session generation cannot carry old authorization.
  const replacement = await login('friend-1', 'REPLACE');
  await expect(
    active.reserve(replacement.scope, sha('generation replacement'), wire),
  ).rejects.toMatchObject({ code: 'ACCESS' });
  await expect(admin.openOperatingWindow(propose(external.data.deploymentId))).rejects.toThrow(
    'suspended predecessor',
  );
  await admin.suspend('OPERATOR_SUSPENSION');
  await admin.verifySuspended();
  await expect(verifyLiveStartup(brokerDb, witness, external)).rejects.toThrow();
  expect((await admin.inspect()).expenditure).toMatchObject({
    debited_dispatches: 24,
    debited_microusd: '5760000',
  });
  expect(await funded(historicalId)).toMatchObject({ state: 'UNCERTAIN', reserved: '240000' });
  expect(
    (
      await operator.query(
        "SELECT access_group,count(*)::int AS calls FROM fg_inference.attempt WHERE state <> 'UNSENT' GROUP BY access_group ORDER BY access_group",
      )
    ).rows,
  ).toEqual([
    { access_group: 'FRIEND', calls: 8 },
    { access_group: 'OWNER', calls: 4 },
    { access_group: 'RELAY', calls: 12 },
  ]);
  await expect(
    admin.openOperatingWindow(
      propose(external.data.deploymentId, [
        { ...grants[1]!, calls: 1 },
        { ...grants[5]!, calls: 1 },
      ]),
    ),
  ).rejects.toThrow('remaining aggregate allocation');
}, 60_000);
