import { afterEach, beforeEach, expect, test } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { realpathSync } from 'node:fs';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import type { Pool } from 'pg';
import type { SavedDecision } from '@funding-guard/contracts';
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
import { createApp } from '../src/http/app.js';
import { kitchenSource } from '../src/application/extraction-provider.js';
import { createInferenceAdmin } from '../src/inference/admin.js';
import {
  brokerRequest,
  closeBroker,
  listenBroker,
  mockTransport,
} from '../src/inference/broker.js';
import { createInferenceLedger } from '../src/inference/ledger.js';
import type { SessionScope } from '../src/inference/ledger.js';
import { exactCommand, mockCostBound, sha } from '../src/inference/policy.js';
import type { Payload } from '../src/inference/policy.js';
import { hostedInference } from '../src/inference/providers.js';

const origin = 'https://localhost:5443';
const transportInput: Payload = {
  operation: 'EXTRACTION',
  payload: {
    source: kitchenSource,
    obligations: [{ id: 'bill-a', projectId: 'project-a' }],
  },
};
const command = exactCommand(transportInput)!;
const signal = () => AbortSignal.timeout(8_000);
let fixture: Awaited<ReturnType<typeof createLocalHostedFixtures>>;
let operator: Pool;
let authPool: Pool;
let brokerPool: Pool;
let admin: ReturnType<typeof createInferenceAdmin>;
let invites: ReturnType<typeof createInviteAdmin>;
let control: ReturnType<typeof createControl>;
let ledger: ReturnType<typeof createInferenceLedger>;
let deadline: Date;
let directory: string;
let witness: string;
let children: ChildProcess[];
const attemptState = async (id: string) =>
  (
    await operator.query(
      'SELECT state, reserved, actual_cost, input_tokens, output_tokens FROM fg_inference.attempt WHERE id = $1',
      [id],
    )
  ).rows[0];
const totals = async () => (await admin.inspect()).expenditure;
const scopeCall = (scope: SessionScope, label: string) => ({
  scope,
  intent: sha(label),
  request: transportInput,
});

beforeEach(async () => {
  children = [];
  deadline = new Date(Date.now() + 7 * 86400000);
  fixture = await createLocalHostedFixtures(
    databaseTestUrl(),
    deadline,
    ['owner', 'friend-1', 'friend-2', 'relay-1'],
    4,
  );
  operator = controlPool(fixture.control.adminDb.href);
  authPool = controlPool(fixture.control.runtime.href);
  brokerPool = controlPool(fixture.broker.href);
  directory = await mkdtemp(join(realpathSync(tmpdir()), 'fgc-'));
  witness = join(directory, 'w');
  admin = createInferenceAdmin(operator, witness);
  invites = createInviteAdmin(operator, deadline);
  control = createControl(authPool, deadline);
  ledger = createInferenceLedger(brokerPool, witness, mockCostBound);
  await admin.initialize(new Date(Date.now() - 40 * 86400000), deadline);
});
afterEach(async () => {
  for (const child of children) {
    if (child.exitCode === null && child.signalCode === null) {
      const done = once(child, 'exit');
      child.kill('SIGKILL');
      await done;
    }
  }
  await Promise.all([operator?.end(), authPool?.end(), brokerPool?.end()]);
  await fixture?.close();
  if (directory) await rm(directory, { recursive: true, force: true });
});

async function login(slot: string, operation: 'ISSUE' | 'REPLACE' = 'ISSUE') {
  const invite = await invites.change({
    operation,
    slot,
    expires: deadline,
    operator: 'test',
    reason: 'Offline governance regression',
  });
  const signed = (await control.redeem(invite!.code))!;
  const workspace = (await control.authenticate(signed.token))!;
  return {
    scope: {
      grant: workspace.grant_id,
      workspace: workspace.id,
      generation: workspace.generation,
      digest: digest(signed.token).toString('hex'),
    },
    headers: {
      Origin: origin,
      Cookie: sessionCookie + '=' + signed.token,
      'Content-Type': 'application/json',
      'X-Workspace-Context': signed.session.context,
      'X-CSRF-Token': signed.session.csrf,
    },
  };
}
async function worker(name: string, mode = '') {
  const socket = join(directory, name);
  const child = spawn(
    process.execPath,
    [
      '--conditions=funding-guard-source',
      '--import',
      'tsx',
      fileURLToPath(new URL('./support/mock-broker-worker.ts', import.meta.url)),
      socket,
      witness,
      mode,
    ],
    {
      env: { PATH: process.env['PATH'], INFERENCE_BROKER_DB: fixture.broker.href },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  children.push(child);
  let output = '';
  child.stdout!.on('data', (chunk) => {
    output += chunk.toString();
  });
  await expect.poll(() => output, { timeout: 6000 }).toContain('ready\n');
  return { child, socket, calls: () => output.match(/^dispatch$/gm)?.length ?? 0 };
}
async function spend(scope: SessionScope, label: string) {
  const hash = sha(label);
  const id = await ledger.reserve(scope, hash, command);
  await ledger.claim(id, scope, hash, command);
  await ledger.settle(id, { input: 200, output: 100 });
  return id;
}

test('real peer processes serialize the last reservation and only one duplicate claim dispatches', async () => {
  await admin.allocate('owner', 'contingency', 1);
  const { scope } = await login('owner');
  const a = await worker('a.sock');
  const b = await worker('b.sock');
  const lock = await operator.connect();
  const inputs = [scopeCall(scope, 'first'), scopeCall(scope, 'second')];
  await lock.query('BEGIN');
  await lock.query('SELECT * FROM fg_inference.deployment FOR UPDATE');
  const requests = [a, b].map((process, index) =>
    brokerRequest(process.socket, '/reserve', inputs[index]!, signal()),
  );
  const outcomes = Promise.allSettled(requests);
  try {
    await expect
      .poll(
        async () =>
          (
            await operator.query(`SELECT count(*)::int AS waiting
      FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'
      AND (query LIKE 'SELECT * FROM fg_inference.deployment ORDER BY operating_sequence%FOR UPDATE'
        OR query LIKE 'SELECT pg_advisory_xact_lock(hashtextextended(%fg_inference:lineage%')`)
          ).rows[0].waiting,
      )
      .toBe(2);
  } finally {
    await lock.query('COMMIT');
    lock.release();
  }
  const reservations = await outcomes;
  expect(reservations.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  const i = reservations.findIndex((r) => r.status === 'fulfilled');
  const reserved = await requests[i]!;
  if (!('id' in reserved)) throw new Error('Reservation expected');
  const input = { ...inputs[i]!, id: reserved.id };
  expect((await attemptState(input.id)).state).toBe('RESERVED');
  const replies = await Promise.allSettled(
    [a, b].map((process) => brokerRequest(process.socket, '/claim', input, signal())),
  );
  expect(replies.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  expect(a.calls() + b.calls()).toBe(1);
  expect(await attemptState(input.id)).toMatchObject({
    state: 'ACCOUNTED',
    reserved: '20000',
    actual_cost: '770',
    input_tokens: 200,
    output_tokens: 100,
  });
  expect(await totals()).toMatchObject({ debited_dispatches: 1, debited_microusd: '20000' });
});

test('grant identity, windows, protected pools, explicit allocation and global monetary and dispatch ceilings', async () => {
  const friend = (await login('friend-1')).scope;
  const relay = (await login('relay-1')).scope;
  await expect(ledger.reserve(friend, sha('none'), command)).rejects.toMatchObject({
    code: 'QUOTA',
  });
  await expect(admin.allocate('friend-1', 'contingency', 11)).rejects.toThrow('unassigned');
  await admin.allocate('friend-1', 'contingency', 1);
  await admin.allocate('relay-1', 'base');
  await expect(admin.reassign('relay-1', 'friend-1', 1)).rejects.toThrow('same group');
  const id = await spend(friend, 'first month');
  expect((await attemptState(id)).state).toBe('ACCOUNTED');
  await operator.query(`BEGIN;
    ALTER TABLE fg_inference.attempt DISABLE TRIGGER fg_attempt_transition;
    UPDATE fg_inference.attempt SET
      reserved_at = date_trunc('month', clock_timestamp()) - interval '3 days',
      claimed_at = date_trunc('month', clock_timestamp()) - interval '2 days',
      finished_at = date_trunc('month', clock_timestamp()) - interval '1 day';
    ALTER TABLE fg_inference.attempt ENABLE TRIGGER fg_attempt_transition;
    COMMIT;`);
  await expect(
    ledger.reserve(friend, sha('after calendar boundary'), command),
  ).rejects.toMatchObject({ code: 'QUOTA' });
  const replacement = (await login('friend-1', 'REPLACE')).scope;
  await operator.query('UPDATE fg_workspace SET generation = generation + 1 WHERE id = $1', [
    friend.workspace,
  ]);
  const next = (await login('friend-1', 'REPLACE')).scope;
  expect(next.grant).toBe(friend.grant);
  expect(next.generation).toBe(friend.generation + 1);
  await expect(ledger.reserve(replacement, sha('old session'), command)).rejects.toMatchObject({
    code: 'ACCESS',
  });
  await expect(ledger.reserve(next, sha('new month or generation'), command)).rejects.toMatchObject(
    { code: 'QUOTA' },
  );
  await operator.query('UPDATE fg_inference.deployment SET monetary_ceiling = 39999');
  await expect(ledger.reserve(relay, sha('money cap'), command)).rejects.toMatchObject({
    code: 'QUOTA',
  });
  await operator.query(
    'UPDATE fg_inference.deployment SET monetary_ceiling = 3000000, dispatch_ceiling = 1',
  );
  await expect(ledger.reserve(relay, sha('dispatch cap'), command)).rejects.toMatchObject({
    code: 'QUOTA',
  });
  await operator.query('UPDATE fg_inference.deployment SET dispatch_ceiling = 150');
  await spend(relay, 'protected relay');
  expect(await totals()).toMatchObject({ debited_dispatches: 2, debited_microusd: '40000' });
});

test('claim rechecks exact bytes, cost proof, revoked and expired grants, and audited unsent cancellation', async () => {
  const { scope } = await login('owner');
  await admin.allocate('owner', 'base');
  const missing = createInferenceLedger(brokerPool, witness, () => null);
  await expect(missing.reserve(scope, sha('missing'), command)).rejects.toMatchObject({
    code: 'BOUND',
  });
  const id = await ledger.reserve(scope, sha('reserved'), command);
  await expect(missing.claim(id, scope, sha('reserved'), command)).rejects.toMatchObject({
    code: 'BOUND',
  });
  const changed = exactCommand({
    operation: 'EXTRACTION',
    payload: { ...transportInput.payload, source: kitchenSource + ' Changed.' },
  })!;
  await expect(ledger.claim(id, scope, sha('reserved'), changed)).rejects.toMatchObject({
    code: 'MISMATCH',
  });
  await operator.query(
    "UPDATE fg_grant SET expires_at = now() - interval '1 second' WHERE id = $1",
    [scope.grant],
  );
  await expect(ledger.claim(id, scope, sha('reserved'), command)).rejects.toMatchObject({
    code: 'ACCESS',
  });
  await operator.query('UPDATE fg_grant SET expires_at = $2 WHERE id = $1', [
    scope.grant,
    deadline,
  ]);
  await invites.change({
    operation: 'REVOKE',
    slot: 'owner',
    operator: 'test',
    reason: 'Revoked before claim',
  });
  await expect(ledger.claim(id, scope, sha('reserved'), command)).rejects.toMatchObject({
    code: 'ACCESS',
  });
  await admin.cancel(id);
  expect((await attemptState(id)).state).toBe('UNSENT');
  const newer = (await login('owner', 'REPLACE')).scope;
  await expect(ledger.reserve(newer, sha('reserved'), command)).rejects.toMatchObject({
    code: 'PREVIOUS',
  });
  expect(await totals()).toMatchObject({ debited_dispatches: 0, debited_microusd: '0' });
  const held = await ledger.reserve(newer, sha('suspend'), command);
  await admin.suspend('OPERATOR_SUSPENSION');
  await expect(ledger.claim(held, newer, sha('suspend'), command)).rejects.toMatchObject({
    code: 'CLOSED',
  });
  expect((await attemptState(held)).state).toBe('RESERVED');
});

test('a live worker retains the execution fence; dead-worker quarantine never refunds or redispatches', async () => {
  await admin.allocate('owner', 'base');
  const { scope } = await login('owner');
  const first = await worker('pause.sock', 'pause');
  const input = scopeCall(scope, 'claimed before crash');
  const id = await ledger.reserve(scope, input.intent, command);
  const reply = brokerRequest(first.socket, '/claim', { ...input, id }, signal()).catch(
    (error: unknown) => error,
  );
  await expect.poll(first.calls).toBe(1);
  expect((await attemptState(id)).state).toBe('SENDING');
  await expect(admin.recoverDead(id)).rejects.toThrow('still present');
  const second = await worker('restart.sock');
  await expect(
    brokerRequest(second.socket, '/claim', { ...input, id }, signal()),
  ).rejects.toMatchObject({ code: 'PREVIOUS' });
  await expect(ledger.reserve(scope, sha('queue blocked'), command)).rejects.toMatchObject({
    code: 'BUSY',
  });
  const dead = once(first.child, 'exit');
  first.child.kill('SIGKILL');
  await dead;
  await reply;
  await admin.recoverDead(id);
  expect((await attemptState(id)).state).toBe('UNCERTAIN');
  expect(second.calls()).toBe(0);
  expect(await totals()).toMatchObject({ debited_dispatches: 1, debited_microusd: '20000' });
  await expect(ledger.reserve(scope, sha('quarantined'), command)).rejects.toMatchObject({
    code: 'CLOSED',
  });
});

test('a database outage or invalid usage prevents new dispatch or a replay after uncertainty', async () => {
  const { scope } = await login('owner');
  await admin.allocate('owner', 'base');
  const broken = controlPool('postgresql://fixture:fixture@127.0.0.1:1/unavailable');
  const socket = join(directory, 'bad.sock');
  let calls = 0;
  const count = async () => {
    calls++;
    return { raw: 'null', input: -1, output: 1 };
  };
  const unavailable = await listenBroker(
    socket,
    createInferenceLedger(broken, witness, mockCostBound),
    count,
  );
  try {
    await expect(
      brokerRequest(socket, '/reserve', scopeCall(scope, 'db down'), signal()),
    ).rejects.toMatchObject({ code: 'UNKNOWN' });
    expect(calls).toBe(0);
  } finally {
    await closeBroker(unavailable, socket);
    await broken.end();
  }
  const broker = await listenBroker(socket, ledger, count);
  const input = scopeCall(scope, 'invalid usage');
  try {
    const id = await ledger.reserve(scope, input.intent, command);
    await expect(brokerRequest(socket, '/claim', { ...input, id }, signal())).rejects.toMatchObject(
      { code: 'UNKNOWN' },
    );
    expect((await attemptState(id)).state).toBe('UNCERTAIN');
    await expect(brokerRequest(socket, '/claim', { ...input, id }, signal())).rejects.toMatchObject(
      { code: 'CLOSED' },
    );
    expect(calls).toBe(1);
    expect(await totals()).toMatchObject({ debited_dispatches: 1, debited_microusd: '20000' });
  } finally {
    await closeBroker(broker, socket);
  }
});

test('authorization stores metadata only and prevents the broker from changing grants, ceilings or prior terminal history', async () => {
  const { scope } = await login('owner');
  await admin.allocate('owner', 'base');
  const id = await spend(scope, 'protected history');
  await expect(authPool.query('SELECT * FROM fg_inference.attempt')).rejects.toMatchObject({
    code: '42501',
  });
  await expect(brokerPool.query('UPDATE fg_grant SET generation = 2')).rejects.toMatchObject({
    code: '42501',
  });
  await expect(
    brokerPool.query('UPDATE fg_inference.deployment SET monetary_ceiling = 1'),
  ).rejects.toMatchObject({ code: '42501' });
  await expect(brokerPool.query('DELETE FROM fg_inference.event')).rejects.toMatchObject({
    code: '42501',
  });
  await expect(
    brokerPool.query(
      "UPDATE fg_inference.attempt SET state = 'SENDING', finished_at = NULL WHERE id = $1",
      [id],
    ),
  ).rejects.toMatchObject({ code: '23514' });
  await expect(
    operator.query("UPDATE fg_inference.attempt SET intent_digest = repeat('a',64) WHERE id = $1", [
      id,
    ]),
  ).rejects.toMatchObject({ code: '23514' });
  await expect(
    operator.query("UPDATE fg_inference.event SET kind = 'CHANGED' WHERE attempt_id = $1", [id]),
  ).rejects.toMatchObject({ code: '23514' });
  const stored = (await operator.query('SELECT * FROM fg_inference.attempt WHERE id = $1', [id]))
    .rows[0];
  expect(JSON.stringify(stored)).not.toContain(kitchenSource);
  expect(stored.session_binding.toString('hex')).not.toBe(scope.digest);
  const target = new URL(fixture.broker);
  target.pathname = fixture.credentials.get('owner')!.pathname;
  const foreign = controlPool(target.href);
  try {
    await expect(foreign.query('SELECT 1')).rejects.toMatchObject({ code: '42501' });
  } finally {
    await foreign.end();
  }
});

test('lost reservation and claim acknowledgements do not dispatch or regenerate authorization', async () => {
  const { scope } = await login('owner');
  await admin.allocate('owner', 'base');
  const first = scopeCall(scope, 'reservation acknowledgement lost');
  const second = scopeCall(scope, 'claim acknowledgement lost');
  const socket = join(directory, 'ack.sock');
  let reservedId = '';
  let calls = 0;
  const broker = await listenBroker(
    socket,
    {
      ...ledger,
      async reserve(...args) {
        const id = await ledger.reserve(...args);
        if (args[1] === first.intent) {
          reservedId = id;
          throw new Error('Reservation committed; acknowledgement lost');
        }
        return id;
      },
      async claim(...args) {
        await ledger.claim(...args);
        throw new Error('Claim committed; acknowledgement lost');
      },
    },
    async (...args) => {
      calls++;
      return mockTransport(...args);
    },
  );
  try {
    await expect(brokerRequest(socket, '/reserve', first, signal())).rejects.toMatchObject({
      code: 'UNKNOWN',
    });
    expect((await attemptState(reservedId)).state).toBe('RESERVED');
    await expect(ledger.reserve(scope, first.intent, command)).rejects.toMatchObject({
      code: 'PREVIOUS',
    });
    await admin.cancel(reservedId);
    const reservation = await brokerRequest(socket, '/reserve', second, signal());
    if (!('id' in reservation)) throw new Error('Expected reservation');
    await expect(
      brokerRequest(socket, '/claim', { ...second, id: reservation.id }, signal()),
    ).rejects.toMatchObject({ code: 'UNKNOWN' });
    expect((await attemptState(reservation.id)).state).toBe('SENDING');
    await expect(ledger.claim(reservation.id, scope, second.intent, command)).rejects.toMatchObject(
      { code: 'PREVIOUS' },
    );
    expect(calls).toBe(0);
  } finally {
    await closeBroker(broker, socket);
  }
});

test('a lost settlement leaves SENDING debited and a clean process cannot repeat the transport', async () => {
  const { scope } = await login('owner');
  await admin.allocate('owner', 'base');
  const client = controlPool(fixture.broker.href);
  const flaky = createInferenceLedger(client, witness, mockCostBound);
  const input = scopeCall(scope, 'settlement lost');
  const id = await flaky.reserve(scope, input.intent, command);
  const socket = join(directory, 'settlement.sock');
  const broker = await listenBroker(socket, flaky, async (...args) => {
    await client.end();
    return mockTransport(...args);
  });
  try {
    await expect(brokerRequest(socket, '/claim', { ...input, id }, signal())).rejects.toMatchObject(
      { code: 'UNKNOWN' },
    );
    expect((await attemptState(id)).state).toBe('SENDING');
    const restarted = await worker('other.sock');
    await expect(
      brokerRequest(restarted.socket, '/claim', { ...input, id }, signal()),
    ).rejects.toMatchObject({ code: 'PREVIOUS' });
    expect(restarted.calls()).toBe(0);
    expect(await totals()).toMatchObject({ debited_dispatches: 1, debited_microusd: '20000' });
  } finally {
    await closeBroker(broker, socket);
  }
});

test('external witness quarantines an older database that omits a dispatched attempt', async () => {
  await admin.allocate('owner', 'base');
  const { scope } = await login('owner');
  const id = await spend(scope, 'booked before restore');
  expect((await attemptState(id)).state).toBe('ACCOUNTED');
  // Simulate an operator restoring an image predating the attempt, keeping the external witness.
  await operator.query(
    'TRUNCATE fg_inference.usage_observation, fg_inference.event, fg_inference.attempt',
  );
  await expect(ledger.reserve(scope, sha('after restore'), command)).rejects.toMatchObject({
    code: 'CLOSED',
  });
  expect((await admin.inspect()).policy.suspended).toBe(true);
  expect(
    (await operator.query('SELECT kind FROM fg_inference.event ORDER BY id DESC LIMIT 1')).rows[0],
  ).toEqual({ kind: 'WITNESS_FENCE' });
});

test('hosted routes use only the mock broker, cache accepted V2, and keep manual and deterministic workflows after exhaustion', async () => {
  const owner = await login('owner');
  const friend = await login('friend-1');
  await admin.allocate('owner', 'contingency', 2);
  const registry = await openWorkspaceRegistry(
    control,
    fixture.credentials,
    fixture.control.runtime,
    4,
  );
  const socket = join(directory, 'http.sock');
  let calls = 0;
  const broker = await listenBroker(socket, ledger, async (...args) => {
    calls++;
    return mockTransport(...args);
  });
  const app = createApp(undefined, () => {}, {
    control,
    registry,
    origin,
    cursorKey: newToken(),
    inference: hostedInference(socket, true, true),
  }).listen(0, '127.0.0.1');
  await once(app, 'listening');
  const url = 'http://127.0.0.1:' + (app.address() as { port: number }).port;
  const post = (path: string, body: unknown, session?: typeof owner, extra = {}) =>
    fetch(url + '/api/' + path, {
      method: 'POST',
      headers: {
        Origin: origin,
        'Content-Type': 'application/json',
        ...session?.headers,
        ...extra,
      },
      body: JSON.stringify(body),
    });
  const extraction = {
    expectedSnapshotVersion: 1,
    sourceType: 'SUPPLIER_EMAIL',
    sourceReference: 'offline fixture',
    originalText: kitchenSource,
    observedAt: '2026-11-30T12:00:00Z',
    expectedProvider: 'MOCK',
  };
  const proposal = {
    transfers: [{ sourceAccountId: 'A', destinationAccountId: 'B', amountCents: 400000 }],
    alternativeDestinationAccountId: 'B',
  };
  try {
    expect((await post('evidence/extract', extraction)).status).toBe(401);
    const denied = await post('evidence/extract', extraction, friend);
    expect(denied.status).toBe(429);
    expect(await denied.json()).toMatchObject({ error: { code: 'AI_QUOTA_EXHAUSTED' } });
    expect(calls).toBe(0);
    expect(await totals()).toMatchObject({ debited_dispatches: 0 });
    const saved = (await (
      await post('decisions/evaluate', proposal, owner)
    ).json()) as SavedDecision;
    const explain = (mode = 'EXPLAIN') =>
      post(
        `decisions/${saved.id}/intelligence/narrative`,
        {
          mode,
          expectedSnapshotVersion: 1,
        },
        owner,
      );
    const first = await explain();
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({ origin: 'MOCK' });
    expect(await (await explain()).json()).toMatchObject({ origin: 'MOCK' });
    expect(calls).toBe(1);
    const restarted = await openWorkspaceRegistry(
      control,
      fixture.credentials,
      fixture.control.runtime,
      4,
    );
    const secondApi = createApp(undefined, () => {}, {
      control,
      registry: restarted,
      origin,
      cursorKey: newToken(),
      inference: hostedInference(socket, true, true),
    }).listen(0, '127.0.0.1');
    try {
      await once(secondApi, 'listening');
      const response = await fetch(
        'http://127.0.0.1:' +
          (secondApi.address() as { port: number }).port +
          `/api/decisions/${saved.id}/intelligence/narrative`,
        {
          method: 'POST',
          headers: owner.headers,
          body: JSON.stringify({ mode: 'EXPLAIN', expectedSnapshotVersion: 1 }),
        },
      );
      expect(await response.json()).toMatchObject({
        origin: 'DETERMINISTIC',
        fallbackReason: 'PROVIDER_PREVIOUS_ATTEMPT',
      });
      expect(calls).toBe(1);
    } finally {
      await new Promise<void>((done) => secondApi.close(() => done()));
      await restarted.close();
    }
    const selected = await post(
      `decisions/${saved.id}/select`,
      {
        planId: saved.results.plans[0]!.id,
        expectedSnapshotVersion: 1,
        acknowledgements: { residualPortfolioGaps: false },
      },
      owner,
      { 'Idempotency-Key': 'offline-selection' },
    );
    expect(selected.status).toBe(200);
    const extracted = await post('evidence/extract', extraction, owner);
    expect(extracted.status).toBe(201);
    const extractedBody = (await extracted.json()) as {
      evidence: { id: string; comparedRevisionId: string };
    };
    expect(extractedBody).toMatchObject({
      evidence: {
        status: 'PENDING_REVIEW',
        extraction: { metadata: { origin: 'MOCK', outcome: 'EXTRACTED', model: null } },
      },
    });
    const exhausted = await post(
      'evidence/extract',
      { ...extraction, expectedSnapshotVersion: 2 },
      owner,
    );
    expect(await exhausted.json()).toMatchObject({ error: { code: 'AI_QUOTA_EXHAUSTED' } });
    const current = (await (
      await post('decisions/evaluate', proposal, owner)
    ).json()) as SavedDecision;
    const fallback = await post(
      `decisions/${current.id}/intelligence/narrative`,
      { mode: 'EXPLAIN', expectedSnapshotVersion: 2 },
      owner,
    );
    expect(await fallback.json()).toMatchObject({
      origin: 'DETERMINISTIC',
      fallbackReason: 'PROVIDER_QUOTA',
    });
    const { expectedProvider, ...manual } = extraction;
    expect(expectedProvider).toBe('MOCK');
    const written = await post(
      'evidence',
      {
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
      },
      owner,
    );
    expect(written.status).toBe(201);
    const manualRecord = (await written.json()) as { evidence: { id: string } };
    expect(
      (
        await post(
          `evidence/${extractedBody.evidence.id}/review`,
          {
            action: 'DISMISS',
            expectedSnapshotVersion: 3,
            expectedRevisionId: extractedBody.evidence.comparedRevisionId,
            reason: 'Synthetic review',
          },
          owner,
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await post(
          `evidence/${manualRecord.evidence.id}/review`,
          {
            action: 'DISMISS',
            expectedSnapshotVersion: 4,
            expectedRevisionId: null,
            reason: 'Synthetic review',
          },
          owner,
        )
      ).status,
    ).toBe(200);
    const after = (await (
      await post('decisions/evaluate', proposal, owner)
    ).json()) as SavedDecision;
    expect(
      (
        await post(
          `decisions/${after.id}/select`,
          {
            planId: after.results.plans[0]!.id,
            expectedSnapshotVersion: 5,
            acknowledgements: { residualPortfolioGaps: false },
          },
          owner,
          { 'Idempotency-Key': 'selection-after-exhaustion' },
        )
      ).status,
    ).toBe(200);
    expect(calls).toBe(2);
  } finally {
    await new Promise<void>((done) => app.close(() => done()));
    await closeBroker(broker, socket);
    await registry.close();
  }
});

test('a provider dispatch is accounted even when another writer makes extraction stale', async () => {
  const { scope } = await login('owner');
  await admin.allocate('owner', 'base');
  const registry = await openWorkspaceRegistry(
    control,
    fixture.credentials,
    fixture.control.runtime,
    4,
  );
  const services = registry.forWorkspace(
    (await control.registry()).find((r) => r.id === scope.workspace)!,
  );
  const socket = join(directory, 'stale.sock');
  let release!: () => void;
  let entered!: () => void;
  const ready = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const pause = new Promise<void>((resolve) => {
    release = resolve;
  });
  const broker = await listenBroker(socket, ledger, async (...args) => {
    entered();
    await pause;
    return mockTransport(...args);
  });
  const request = {
    expectedSnapshotVersion: 1,
    sourceType: 'SUPPLIER_EMAIL',
    sourceReference: 'Offline freshness regression',
    observedAt: '2026-11-30T12:00:00Z',
    originalText: kitchenSource,
    expectedProvider: 'MOCK',
  };
  const extraction = services.extract(
    request,
    hostedInference(socket, true, false).providers(scope).extract,
  );
  const outcome = extraction.catch((error: unknown) => error);
  try {
    await ready;
    await services.submit({
      expectedSnapshotVersion: 1,
      sourceType: request.sourceType,
      sourceReference: 'Independent manual writer',
      observedAt: request.observedAt,
      originalText: 'Independent synthetic evidence',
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
    release();
    await outcome;
    await closeBroker(broker, socket);
    await registry.close();
  }
  expect(await outcome).toMatchObject({ code: 'STALE_SNAPSHOT' });
  const recorded = (await admin.inspect()).attempts;
  expect(recorded).toHaveLength(1);
  expect(recorded[0]).toMatchObject({ state: 'ACCOUNTED', reserved: '20000' });
});

test.each(['OPERATOR_SUSPENSION', 'RESTORE_QUARANTINE'] as const)(
  '%s persists a DB suspension after witness access fails',
  async (kind) => {
    const { scope } = await login('owner');
    await admin.allocate('owner', 'base');
    const id = await ledger.reserve(scope, sha('held'), command);
    const withoutWitness = createInferenceAdmin(operator, join(directory, 'absent'));
    await withoutWitness.suspend(kind);
    expect((await admin.inspect()).policy.suspended).toBe(true);
    expect(
      (await operator.query('SELECT kind,details FROM fg_inference.event ORDER BY id DESC LIMIT 1'))
        .rows[0],
    ).toEqual({ kind, details: { witness: 'DEGRADED' } });
    await expect(ledger.claim(id, scope, sha('held'), command)).rejects.toMatchObject({
      code: 'CLOSED',
    });
    expect((await attemptState(id)).state).toBe('RESERVED');
  },
);

test('hosted extraction timeout never persists a guessed outcome when the broker later accounts for a call', async () => {
  const owner = await login('owner');
  await admin.allocate('owner', 'base');
  const registry = await openWorkspaceRegistry(
    control,
    fixture.credentials,
    fixture.control.runtime,
    4,
    undefined,
    undefined,
    2000,
  );
  const socket = join(directory, 'timeout.sock');
  let release!: () => void;
  const ready = new Promise<void>((resolve) => {
    release = resolve;
  });
  let calls = 0;
  const broker = await listenBroker(socket, ledger, async (...args) => {
    calls++;
    await ready;
    return mockTransport(...args);
  });
  const app = createApp(undefined, () => {}, {
    control,
    registry,
    origin,
    cursorKey: newToken(),
    inference: hostedInference(socket, true, false),
  }).listen(0, '127.0.0.1');
  try {
    await once(app, 'listening');
    const url = 'http://127.0.0.1:' + (app.address() as { port: number }).port;
    const request = {
      expectedSnapshotVersion: 1,
      sourceType: 'SUPPLIER_EMAIL',
      sourceReference: 'Timeout regression',
      observedAt: '2026-11-30T12:00:00Z',
      originalText: kitchenSource,
      expectedProvider: 'MOCK',
    };
    const send = () =>
      fetch(url + '/api/evidence/extract', {
        method: 'POST',
        headers: owner.headers,
        body: JSON.stringify(request),
      });
    const response = await send();
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ error: { code: 'AI_OUTCOME_UNKNOWN' } });
    expect(calls).toBe(1);
    expect((await admin.inspect()).attempts[0]?.state).toBe('SENDING');
    release();
    await expect.poll(async () => (await admin.inspect()).attempts[0]?.state).toBe('ACCOUNTED');
    const history = await fetch(url + '/api/evidence', { headers: owner.headers });
    expect(await history.json()).toMatchObject({ items: [] });
    expect((await send()).status).toBe(409);
    expect(calls).toBe(1);
  } finally {
    release();
    await new Promise<void>((done) => app.close(() => done()));
    await closeBroker(broker, socket);
    await registry.close();
  }
});
