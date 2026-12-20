import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { createLocalHostedFixtures } from '../scripts/hosted/local-fixtures.js';
import { databaseTestUrl } from './database.helpers.js';
import {
  createControl,
  controlPool,
  newToken,
  digest,
  sessionCookie,
  lockGrant,
} from '../src/access/control.js';
import { createInviteAdmin } from '../src/access/admin.js';
import { openWorkspaceRegistry } from '../src/access/registry.js';
import { createApp } from '../src/http/app.js';
import type { Server } from 'node:http';
import type { Pool } from 'pg';
import { fixtureProvider } from '../src/application/extraction-provider.js';

const slots = [
  'owner',
  ...Array.from({ length: 6 }, (_, i) => `friend-${i + 1}`),
  ...Array.from({ length: 4 }, (_, i) => `relay-${i + 1}`),
];
const origin = 'https://localhost:5443';
const deadline = new Date(Date.now() + 7 * 86400000);
const future = new Date(Date.now() + 2 * 86400000);
type Session = { cookie: string; context: string; csrf: string; journal: string };
const proposal = {
  transfers: [{ sourceAccountId: 'A', destinationAccountId: 'B', amountCents: 400000 }],
  alternativeDestinationAccountId: 'B',
};

const additionEvidence = {
  expectedSnapshotVersion: 1,
  sourceType: 'MANUAL_NOTE',
  sourceReference: 'Workspace addition regression',
  originalText: 'Synthetic evidence retained during workspace addition.',
  observedAt: '2026-11-30T12:00:00Z',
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
describe('hosted access with disposable databases', () => {
  let fixture: Awaited<ReturnType<typeof createLocalHostedFixtures>>;
  let runtime: Pool;
  let operator: Pool;
  let registry: Awaited<ReturnType<typeof openWorkspaceRegistry>>;
  let server: Server;
  let endPoint: string;
  let admin: ReturnType<typeof createInviteAdmin>;
  const audit: unknown[] = [];
  let mockCalls = 0;

  beforeAll(async () => {
    fixture = await createLocalHostedFixtures(
      databaseTestUrl(),
      deadline,
      slots.slice(0, -1),
      slots.length,
    );
    expect(fixture.credentials.size).toBe(10);
    runtime = controlPool(fixture.control.runtime.href);
    operator = controlPool(fixture.control.adminDb.href);
    admin = createInviteAdmin(operator, deadline);
    const control = createControl(runtime, deadline);
    const openRegistry = () =>
      openWorkspaceRegistry(control, fixture.credentials, fixture.control.runtime, slots.length, {
        ...fixtureProvider,
        infer(input) {
          mockCalls++;
          return fixtureProvider.infer(input);
        },
      });
    const initial = await openRegistry();
    const owner = (await control.registry()).find((row) => row.database_key === 'owner')!;
    let saved;
    let evidence;
    try {
      const services = initial.forWorkspace(owner);
      saved = await services.evaluate(proposal);
      evidence = await services.submit(additionEvidence);
    } finally {
      await initial.close();
    }
    await fixture.add(slots.at(-1)!);
    await expect(fixture.add('friend-7')).rejects.toThrow('capacity');
    registry = await openRegistry();
    expect((await registry.forWorkspace(owner).decision(saved.id)).decision).toEqual(saved);
    expect((await registry.forWorkspace(owner).evidence({ limit: 20 })).items).toContainEqual(
      evidence.evidence,
    );
    server = createApp(undefined, (event) => audit.push(event), {
      control,
      registry,
      origin,
      cursorKey: newToken(),
    }).listen(0, '127.0.0.1');
    await new Promise<void>((done) => server.once('listening', done));
    endPoint = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  }, 60000);

  afterAll(async () => {
    if (server) await new Promise<void>((done) => server.close(() => done()));
    await registry?.close();
    await runtime?.end();
    await operator?.end();
    await fixture?.close();
  });

  async function call(
    path: string,
    options: {
      body?: unknown;
      session?: Session;
      headers?: Record<string, string>;
      method?: string;
    } = {},
  ) {
    const headers = new Headers();
    if (options.body !== undefined) {
      headers.set('Content-Type', 'application/json');
      headers.set('Origin', origin);
    }
    if (options.session) {
      headers.set('Cookie', options.session.cookie);
      headers.set('X-Workspace-Context', options.session.context);
      headers.set('X-CSRF-Token', options.session.csrf);
    }
    for (const [name, value] of Object.entries(options.headers ?? {})) {
      if (value === '') headers.delete(name);
      else headers.set(name, value);
    }
    return fetch(endPoint + path, {
      method: options.method ?? (options.body === undefined ? 'GET' : 'POST'),
      headers,
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    });
  }
  const issue = async (slot: string, operation: 'ISSUE' | 'REPLACE' = 'ISSUE', expires = future) =>
    (await admin.change({
      operation,
      slot,
      expires,
      operator: 'fixture-owner',
      reason: 'Offline regression',
    }))!;
  const login = (code: string, headers?: Record<string, string>) =>
    call('/api/session/redeem', { body: { code }, ...(headers ? { headers } : {}) });
  async function identity(response: Response): Promise<Session> {
    expect(response.status).toBe(200);
    return {
      ...((await response.json()) as { session: Session }).session,
      cookie: response.headers.get('set-cookie')!.split(';')[0]!,
    };
  }

  test('all eleven slots open against independent seeded databases with denied cross-logins', async () => {
    expect(await admin.list()).toHaveLength(11);
    expect(fixture.credentials.size).toBe(11);
    for (const slot of slots) {
      const session = await identity(await login((await issue(slot)).code));
      const portfolio = await call('/api/portfolio', { session });
      expect(portfolio.status).toBe(200);
      const data = (await portfolio.json()) as {
        snapshot: { businessId: string; version: number; obligations: { id: string }[] };
      };
      expect(data.snapshot).toMatchObject({
        businessId: 'business-demo',
        version: slot === 'owner' ? 2 : 1,
      });
      expect(data.snapshot.obligations.some(({ id }) => id === 'bill-a')).toBe(true);
    }
    const targets = [...fixture.credentials.values(), fixture.control.runtime];
    for (const login of targets) {
      // Probe one database at a time so the role connection limit cannot mask CONNECT denial.
      for (const target of targets.filter((target) => target !== login)) {
        const wrong = new URL(login);
        wrong.pathname = target.pathname;
        const pool = controlPool(wrong.href);
        try {
          await expect(pool.query('SELECT 1')).rejects.toMatchObject({ code: '42501' });
        } finally {
          await pool.end();
        }
      }
    }
    await expect(runtime.query('UPDATE fg_grant SET expires_at = now()')).rejects.toMatchObject({
      code: '42501',
    });
    await expect(runtime.query('INSERT INTO fg_workspace DEFAULT VALUES')).rejects.toMatchObject({
      code: '42501',
    });
    await expect(runtime.query('INSERT INTO fg_invitation DEFAULT VALUES')).rejects.toMatchObject({
      code: '42501',
    });
  });

  test('startup refuses swapped valid databases, a generation mismatch and missing identity', async () => {
    const verify = (credentials = fixture.credentials) =>
      openWorkspaceRegistry(
        createControl(runtime, deadline),
        credentials,
        fixture.control.runtime,
        slots.length,
      );
    const swapped = new Map(fixture.credentials);
    const friend = swapped.get('friend_1')!;
    swapped.set('friend_1', swapped.get('relay_1')!);
    swapped.set('relay_1', friend);
    await expect(verify(swapped)).rejects.toThrow('registry could not be verified');
    const reader = controlPool(friend.href);
    try {
      await expect(
        reader.query('UPDATE fg_workspace_binding.identity SET generation = 2'),
      ).rejects.toMatchObject({ code: '42501' });
      await expect(reader.query('DROP TABLE fg_workspace_binding.identity')).rejects.toMatchObject({
        code: '42501',
      });
    } finally {
      await reader.end();
    }
    const ownerUrl = new URL(fixture.control.adminDb);
    ownerUrl.pathname = friend.pathname;
    const db = controlPool(ownerUrl.href);
    const connection = await db.connect();
    try {
      // Commit each perturbation so that independent startup connections can see it.
      const original = (await connection.query('SELECT * FROM fg_workspace_binding.identity'))
        .rows[0];
      await connection.query('UPDATE fg_workspace_binding.identity SET generation = 2');
      await expect(verify()).rejects.toThrow('registry could not be verified');
      await connection.query('DELETE FROM fg_workspace_binding.identity');
      await expect(verify()).rejects.toThrow('registry could not be verified');
      await connection.query('ALTER TABLE fg_workspace_binding.identity RENAME TO hidden_identity');
      await expect(verify()).rejects.toThrow('registry could not be verified');
      await connection.query('ALTER TABLE fg_workspace_binding.hidden_identity RENAME TO identity');
      await connection.query(
        'INSERT INTO fg_workspace_binding.identity(workspace_id,generation) VALUES ($1,$2)',
        [original.workspace_id, original.generation],
      );
    } finally {
      connection.release();
      await db.end();
    }
  });

  test('redemption is atomic, digest-only and rotates rather than adopting a supplied cookie', async () => {
    const old = await identity(await login((await issue('friend-3', 'REPLACE')).code));
    const invitation = await issue('relay-3', 'REPLACE', new Date(deadline.getTime() + 86400000));
    expect(invitation.expires).toEqual(deadline);
    const attempts = await Promise.all(
      Array.from({ length: 6 }, () => login(invitation.code, { Cookie: old.cookie })),
    );
    expect(attempts.map((res) => res.status).sort()).toEqual([200, 401, 401, 401, 401, 401]);
    const winner = attempts.find((response) => response.ok)!;
    const attributes = winner.headers.get('set-cookie')!;
    expect(attributes).toMatch(/^__Host-fg_session=/);
    for (const attr of ['Path=/', 'Secure', 'HttpOnly', 'SameSite=Strict'])
      expect(attributes).toContain(attr);
    expect(attributes).not.toContain('Domain=');
    const session = await identity(winner);
    expect(session.cookie).not.toBe(old.cookie);
    expect(session.cookie).not.toContain(invitation.code);
    expect((await call('/api/portfolio', { session: old })).status).toBe(401);
    expect(
      (await call('/api/portfolio', { session: { ...old, cookie: session.cookie } })).status,
    ).toBe(409);
    const hashed = await operator.query(
      'SELECT digest, consumed_at FROM fg_invitation WHERE id = $1',
      [invitation.id],
    );
    expect(hashed.rows[0]).toMatchObject({
      digest: digest(invitation.code),
      consumed_at: expect.any(Date),
    });
    expect(JSON.stringify(audit)).not.toContain(invitation.code);
    expect(JSON.stringify(audit)).not.toContain(session.cookie);
  });

  test('invalid, consumed, expired and revoked codes share a response; revocation invalidates an active session', async () => {
    const revoked = await issue('relay-4', 'REPLACE');
    const revokedSession = await identity(await login(revoked.code));
    await admin.change({
      operation: 'REVOKE',
      slot: 'relay-4',
      operator: 'fixture-owner',
      reason: 'Offline revocation',
    });
    expect((await call('/api/portfolio', { session: revokedSession })).status).toBe(401);
    const expired = await issue('friend-5', 'REPLACE');
    await operator.query(
      "UPDATE fg_invitation SET expires_at = now() - interval '1 second' WHERE id = $1",
      [expired.id],
    );
    const consumed = await issue('friend-6', 'REPLACE');
    await login(consumed.code);
    for (const code of [newToken(), revoked.code, expired.code, consumed.code, 'invalid']) {
      const response = await login(code);
      expect(response.status).toBe(401);
      expect(await response.json()).toMatchObject({ error: { code: 'INVITATION_UNAVAILABLE' } });
    }
    const session = await identity(await login((await issue('friend-4', 'REPLACE')).code));
    await operator.query(
      "UPDATE fg_session SET idle_until = now() - interval '1 second' WHERE digest = $1",
      [digest(session.cookie.slice(sessionCookie.length + 1))],
    );
    expect((await call('/api/portfolio', { session })).status).toBe(401);
  });

  test('origin and CSRF checks reject mutations before invoking providers', async () => {
    const invitation = await issue('owner', 'REPLACE');
    for (const value of ['', 'null', 'https://other.example']) {
      expect((await login(invitation.code, { Origin: value })).status).toBe(403);
    }
    const session = await identity(await login(invitation.code));
    for (const value of ['', 'null', 'https://other.example']) {
      expect(
        (await call('/api/evidence/extract', { session, body: {}, headers: { Origin: value } }))
          .status,
      ).toBe(403);
    }
    for (const value of ['', newToken()]) {
      expect(
        (
          await call('/api/evidence/extract', {
            session,
            body: {},
            headers: { 'X-CSRF-Token': value },
          })
        ).status,
      ).toBe(403);
    }
    expect(mockCalls).toBe(0);
    expect((await call('/api/session/logout', { session, body: {} })).status).toBe(200);
    expect((await call('/api/portfolio', { session })).status).toBe(401);
  });

  test('all protected reads and mutations require authentication', async () => {
    for (const route of ['/api/portfolio', '/api/decisions', '/api/decisions/any', '/api/evidence'])
      expect((await call(route)).status).toBe(401);
    for (const route of [
      '/api/decisions/evaluate',
      '/api/decisions/any/intelligence',
      '/api/decisions/any/intelligence/narrative',
      '/api/decisions/any/select',
      '/api/evidence',
      '/api/evidence/extract',
      '/api/evidence/any/review',
      '/api/session/logout',
    ])
      expect((await call(route, { body: {} })).status).toBe(401);
    expect(mockCalls).toBe(0);
  });

  test('concurrent redemption and revocation serialize on the grant lock', async () => {
    const slot = 'friend-2';
    const invite = await issue(slot, 'REPLACE');
    const grant = (
      await operator.query<{ id: string }>('SELECT id FROM fg_grant WHERE slot = $1', [slot])
    ).rows[0]!;
    const hold = await operator.connect();
    await hold.query('BEGIN');
    await lockGrant(hold, grant.id);
    const revoke = admin.change({
      operation: 'REVOKE',
      slot,
      operator: 'fixture-owner',
      reason: 'Concurrent withdrawal',
    });
    let redemption: Promise<Response> | undefined;
    try {
      const waiters = async () =>
        (
          await runtime.query<{ waiting: number }>(
            "SELECT count(*)::int AS waiting FROM pg_locks WHERE locktype = 'advisory' AND NOT granted AND database = (SELECT oid FROM pg_database WHERE datname = current_database())",
          )
        ).rows[0]?.waiting;
      await expect.poll(waiters).toBe(1);
      redemption = login(invite.code);
      await expect.poll(waiters).toBe(2);
    } finally {
      await hold.query('COMMIT');
      hold.release();
      const [, response] = await Promise.all([revoke, redemption]);
      if (response) expect(response.status).toBe(401);
    }
    expect(
      (await operator.query('SELECT consumed_at FROM fg_invitation WHERE id = $1', [invite.id]))
        .rows[0]?.consumed_at,
    ).toBeNull();
  });

  test('activity cannot extend absolute expiry and an expired session fails closed', async () => {
    const session = await identity(await login((await issue('friend-5', 'REPLACE')).code));
    const key = digest(session.cookie.slice(sessionCookie.length + 1));
    const {
      rows: [limit],
    } = await operator.query(
      "UPDATE fg_session SET expires_at = now() + interval '10 minutes', idle_until = now() + interval '1 minute' WHERE digest = $1 RETURNING expires_at",
      [key],
    );
    expect((await call('/api/portfolio', { session })).status).toBe(200);
    expect(
      (
        await operator.query('SELECT idle_until, expires_at FROM fg_session WHERE digest = $1', [
          key,
        ])
      ).rows[0],
    ).toEqual({
      idle_until: limit!.expires_at,
      expires_at: limit!.expires_at,
    });
    await operator.query(
      "UPDATE fg_session SET expires_at = now() - interval '1 second', idle_until = now() - interval '2 seconds' WHERE digest = $1",
      [key],
    );
    expect((await call('/api/portfolio', { session })).status).toBe(401);
  });

  test('unavailable control database fails closed for existing sessions and redemption', async () => {
    const session = await identity(await login((await issue('friend-6', 'REPLACE')).code));
    const invite = await issue('friend-5', 'REPLACE');
    const unreachable = new URL(fixture.control.runtime);
    // Real PostgreSQL endpoint with no grant to the database named here.
    unreachable.pathname = fixture.credentials.get('friend_6')!.pathname;
    const pool = controlPool(unreachable.href);
    const isolated = createApp(undefined, () => {}, {
      control: createControl(pool, deadline),
      registry,
      origin,
      cursorKey: newToken(),
    }).listen(0, '127.0.0.1');
    await new Promise<void>((done) => isolated.once('listening', done));
    const base = `http://127.0.0.1:${(isolated.address() as { port: number }).port}`;
    try {
      for (const response of [
        await fetch(base + '/api/session', { headers: { Cookie: session.cookie } }),
        await fetch(base + '/api/portfolio', {
          headers: { Cookie: session.cookie, 'X-Workspace-Context': session.context },
        }),
        await fetch(base + '/api/session/redeem', {
          method: 'POST',
          headers: { Origin: origin, 'Content-Type': 'application/json' },
          body: JSON.stringify({ code: invite.code }),
        }),
      ]) {
        expect(response.status).toBe(503);
        expect(response.headers.has('Set-Cookie')).toBe(false);
        expect(await response.json()).toMatchObject({ error: { code: 'ACCESS_UNAVAILABLE' } });
      }
      expect((await login(invite.code)).status).toBe(200);
    } finally {
      await new Promise<void>((done) => isolated.close(() => done()));
      await pool.end();
    }
  });

  test('foreign records and cursors stay private while identical fixture IDs resolve locally', async () => {
    const a = await identity(await login((await issue('friend-1', 'REPLACE')).code));
    const b = await identity(await login((await issue('relay-1', 'REPLACE')).code));
    const payload = {
      expectedSnapshotVersion: 1,
      sourceType: 'SUPPLIER_EMAIL',
      sourceReference: 'synthetic local inspection',
      originalText: 'Kitchen bill-a outstanding balance USD 10,000.00 due 2026-12-01.',
      observedAt: '2026-11-30T12:00:00Z',
      expectedProvider: 'MOCK',
    };
    const created = await call('/api/evidence/extract', { session: a, body: payload });
    expect(created.status).toBe(201);
    const { evidence } = (await created.json()) as {
      evidence: { id: string; comparedRevisionId: string };
    };
    const review = {
      action: 'CONFIRM',
      expectedSnapshotVersion: 2,
      expectedRevisionId: evidence.comparedRevisionId,
      reason: 'Independently verified',
      correction: {
        obligationId: 'bill-a',
        currency: 'USD',
        amountMeaning: 'OUTSTANDING_BALANCE',
        outstandingAmountCents: 1000000,
        dueDate: '2026-12-01',
      },
    };
    expect(
      (
        await call(`/api/evidence/${evidence.id}/review`, {
          session: b,
          body: { ...review, expectedSnapshotVersion: 1 },
        })
      ).status,
    ).toBe(404);
    expect(
      (await call(`/api/evidence/${evidence.id}/review`, { session: a, body: review })).status,
    ).toBe(200);
    for (const [session, amount] of [
      [a, 1000000],
      [b, 800000],
    ] as const) {
      const p = (await (await call('/api/portfolio', { session })).json()) as {
        snapshot: { obligations: { id: string; outstandingAmountCents: number }[] };
      };
      expect(
        p.snapshot.obligations.find((item) => item.id === 'bill-a')?.outstandingAmountCents,
      ).toBe(amount);
    }
    const proposal = {
      transfers: [{ sourceAccountId: 'A', destinationAccountId: 'B', amountCents: 400000 }],
      alternativeDestinationAccountId: 'B',
    };
    const decision = await call('/api/decisions/evaluate', { session: a, body: proposal });
    expect(decision.status).toBe(201);
    const d = (await decision.json()) as { id: string };
    expect((await call(`/api/decisions/${d.id}`, { session: b })).status).toBe(404);
    expect((await call('/api/decisions/evaluate', { session: a, body: proposal })).status).toBe(
      201,
    );
    const { next } = (await (await call('/api/decisions?limit=1', { session: a })).json()) as {
      next: { beforeAt: string; beforeId: string };
    };
    const query = new URLSearchParams(next);
    expect((await call(`/api/decisions?${query}`, { session: b })).status).toBe(400);
    expect((await call(`/api/evidence?${query}`, { session: a })).status).toBe(400);
    expect((await call(`/api/decisions?${query}`, { session: a })).status).toBe(200);
    const recovered = await identity(await login((await issue('friend-1', 'REPLACE')).code));
    expect(recovered.journal).toBe(a.journal);
    expect(recovered.context).not.toBe(a.context);
    expect((await call(`/api/decisions/${d.id}`, { session: recovered })).status).toBe(200);
    expect((await call('/api/portfolio', { session: a })).status).toBe(401);
  });
  test('the same idempotency key cannot find or overwrite a selection from another workspace', async () => {
    const a = await identity(await login((await issue('relay-3', 'REPLACE')).code));
    const b = await identity(await login((await issue('relay-2', 'REPLACE')).code));
    const body = {
      transfers: [{ sourceAccountId: 'A', destinationAccountId: 'B', amountCents: 400000 }],
      alternativeDestinationAccountId: 'B',
    };
    async function save(session: Session) {
      const response = await call('/api/decisions/evaluate', { session, body });
      expect(response.status).toBe(201);
      return (await response.json()) as { id: string; results: { plans: { id: string }[] } };
    }
    const first = await save(a);
    const second = await save(b);
    const planId = first.results.plans[0]!.id;
    expect(second.results.plans[0]?.id).toBe(planId);
    const selection = {
      planId,
      expectedSnapshotVersion: 1,
      acknowledgements: { residualPortfolioGaps: false },
    };
    const select = (session: Session, id: string) =>
      call(`/api/decisions/${id}/select`, {
        session,
        body: selection,
        headers: { 'Idempotency-Key': 'shared-workspace-test-key' },
      });
    const chosen = await select(a, first.id);
    expect(chosen.status).toBe(200);
    const firstRecord = (await chosen.json()) as { id: string; decisionId: string };
    expect((await select(b, first.id)).status).toBe(404);
    const other = await select(b, second.id);
    expect(other.status).toBe(200);
    const secondRecord = (await other.json()) as { id: string; decisionId: string };
    expect(secondRecord.id).not.toBe(firstRecord.id);
    expect(secondRecord.decisionId).toBe(second.id);
    expect(await (await select(a, first.id)).json()).toEqual(firstRecord);
  });
});
