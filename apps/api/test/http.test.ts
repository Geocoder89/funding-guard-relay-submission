import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Server } from 'node:http';
import { createApp } from '../src/http/app.js';
import type { ApiServices } from '../src/application/services.js';
import { ApplicationError } from '../src/application/errors.js';
let server: Server;
let base: string;
const log = vi.fn();
const services = {
  portfolio: vi.fn(),
  evaluate: vi.fn(),
  select: vi.fn(),
  decisions: vi.fn(),
  decision: vi.fn(),
  evidence: vi.fn(),
  submit: vi.fn(),
  extract: vi.fn(),
  review: vi.fn(),
  intelligence: vi.fn<ApiServices['intelligence']>(),
  narrative: vi.fn<ApiServices['narrative']>(),
} satisfies ApiServices;
beforeEach(async () => {
  vi.resetAllMocks();
  server = createApp(services, log).listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No address');
  base = `http://127.0.0.1:${address.port}`;
});
afterEach(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
});
test('minimal liveness, correlation ID and no implementation disclosure', async () => {
  const r = await fetch(`${base}/health`);
  expect(r.status).toBe(200);
  expect(await r.json()).toEqual({ status: 'ok' });
  expect(r.headers.get('x-powered-by')).toBeNull();
  expect(r.headers.get('x-correlation-id')).toBeTruthy();
});
test.each([
  '/api/decisions?limit=51',
  '/api/evidence?beforeId=x',
  '/api/evidence?businessId=other',
])('rejects invalid history query %s', async (path) => {
  expect((await fetch(base + path)).status).toBe(400);
});
test('selection rejects injected amounts and missing key before application invocation', async () => {
  const body = {
    planId: 'p',
    expectedSnapshotVersion: 1,
    acknowledgements: { residualPortfolioGaps: false },
  };
  for (const [headers, value] of [
    [{ 'Content-Type': 'application/json' }, body],
    [
      { 'Content-Type': 'application/json', 'Idempotency-Key': 'k' },
      { ...body, transfers: [] },
    ],
  ] as const)
    expect(
      (
        await fetch(`${base}/api/decisions/d/select`, {
          method: 'POST',
          headers,
          body: JSON.stringify(value),
        })
      ).status,
    ).toBe(400);
  expect(services.select).not.toHaveBeenCalled();
});
test('payload parsing is bounded and malformed JSON is a 400', async () => {
  for (const body of ['{', '"' + 'x'.repeat(70000) + '"'])
    expect(
      (
        await fetch(`${base}/api/evidence`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body,
        })
      ).status,
    ).toBe(400);
});
test.each([
  [404, 'DECISION_NOT_FOUND'],
  [409, 'STALE_DECISION'],
  [422, 'PLAN_UNSELECTABLE'],
  [503, 'DATABASE_UNAVAILABLE'],
])('stable error status %s', async (status, code) => {
  services.decision.mockRejectedValue(new ApplicationError(Number(status), String(code)));
  const r = await fetch(`${base}/api/decisions/d`);
  expect(r.status).toBe(status);
  expect(await r.json()).toMatchObject({ error: { code } });
});
test('unexpected failures and logs never contain source or credential details', async () => {
  services.portfolio.mockRejectedValue(new Error('SECRET-DOCUMENT postgresql://secret'));
  const r = await fetch(`${base}/api/portfolio`);
  expect(r.status).toBe(500);
  expect(JSON.stringify(await r.json()) + JSON.stringify(log.mock.calls)).not.toContain('SECRET');
  expect(log).toHaveBeenCalledWith(
    expect.objectContaining({ operation: 'PORTFOLIO', outcome: 500 }),
  );
});
test('valid routing keeps server-side scope and returns saved payload', async () => {
  services.evaluate.mockResolvedValue({ id: 'saved', snapshotVersion: 1 });
  const r = await fetch(`${base}/api/decisions/evaluate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ transfers: [], alternativeDestinationAccountId: 'B' }),
  });
  expect(r.status).toBe(201);
  expect(await r.json()).toEqual({ id: 'saved', snapshotVersion: 1 });
});

test.each([
  { expectedSnapshotVersion: 1, facts: {} },
  { expectedSnapshotVersion: 0 },
  { expectedSnapshotVersion: 1, comparisonPlanId: null },
  { expectedSnapshotVersion: 1, prompt: 'arbitrary' },
])('intelligence rejects invalid request %j before dispatch', async (input) => {
  const r = await fetch(base + '/api/decisions/d/intelligence', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  expect(r.status).toBe(400);
  expect(r.headers.get('X-Correlation-Id')).toBeTruthy();
  expect(services.intelligence).not.toHaveBeenCalled();
});
