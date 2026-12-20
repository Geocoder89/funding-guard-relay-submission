import { expect, test, vi } from 'vitest';
import { fetchPortfolio } from '../src/api/client';
import { portfolioFixture } from './portfolio.fixture';
const signal = () => new AbortController().signal;
const response = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
test('retrieves the relative API with cancellation and preserves authoritative values', async () => {
  const data = portfolioFixture();
  const request = vi.fn<typeof fetch>().mockResolvedValue(response(data));
  const abortSignal = signal();
  expect(await fetchPortfolio(abortSignal, request)).toEqual(data);
  expect(request).toHaveBeenCalledWith('/api/portfolio', {
    signal: abortSignal,
    cache: 'no-store',
    credentials: 'same-origin',
    headers: { Accept: 'application/json' },
  });
});
test('does not reconstruct authoritative totals or capacities', async () => {
  const data = portfolioFixture();
  if (!data.evaluation.valid) throw new Error('fixture');
  const changed = {
    ...data,
    evaluation: {
      ...data.evaluation,
      funding: {
        ...data.evaluation.funding,
        totalSettledCents: 12345,
        accounts: data.evaluation.funding.accounts.map((a) => ({
          ...a,
          preferredTransferableCapacityCents: 678,
        })),
      },
    },
  };
  expect(
    await fetchPortfolio(signal(), vi.fn<typeof fetch>().mockResolvedValue(response(changed))),
  ).toEqual(changed);
});
test.each([400, 404, 409, 422, 500, 503])(
  'retains safe error code and correlation at HTTP %s',
  async (status) => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        response({ error: { code: 'DATABASE_UNAVAILABLE', correlationId: 'trace-123' } }, status),
      );
    await expect(fetchPortfolio(signal(), request)).rejects.toMatchObject({
      code: 'DATABASE_UNAVAILABLE',
      correlationId: 'trace-123',
      status,
    });
  },
);
test('non-JSON server error is safe and retains header correlation', async () => {
  const request = vi.fn<typeof fetch>().mockResolvedValue(
    new Response('<html>secret internals</html>', {
      status: 502,
      headers: { 'X-Correlation-Id': 'trace-502' },
    }),
  );
  await expect(fetchPortfolio(signal(), request)).rejects.toMatchObject({
    message: 'HTTP_ERROR',
    code: 'HTTP_ERROR',
    status: 502,
    correlationId: 'trace-502',
  });
});
test('malformed error envelope never exposes raw error text', async () => {
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValue(
      response({ error: { code: 'password: sensitive', correlationId: 'bad trace' } }, 500),
    );
  await expect(fetchPortfolio(signal(), request)).rejects.toMatchObject({
    code: 'HTTP_ERROR',
    correlationId: null,
  });
});
test('network errors are distinct from HTTP failures', async () => {
  await expect(
    fetchPortfolio(signal(), vi.fn<typeof fetch>().mockRejectedValue(new TypeError('private URL'))),
  ).rejects.toMatchObject({ code: 'NETWORK_ERROR', status: null, correlationId: null });
});
test('cancellation is distinguished from network failure', async () => {
  const controller = new AbortController();
  controller.abort();
  await expect(
    fetchPortfolio(
      controller.signal,
      vi.fn<typeof fetch>().mockRejectedValue(new Error('aborted')),
    ),
  ).rejects.toMatchObject({ code: 'REQUEST_CANCELLED' });
});
test('invalid JSON on a successful response fails safely', async () => {
  await expect(
    fetchPortfolio(signal(), vi.fn<typeof fetch>().mockResolvedValue(new Response('not json'))),
  ).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
});
test.each([
  null,
  {},
  { snapshot: {} },
  { ...portfolioFixture(), obligationRevisions: null },
  { ...portfolioFixture(), snapshot: { ...portfolioFixture().snapshot, currency: 'CAD' } },
  { ...portfolioFixture(), snapshot: { ...portfolioFixture().snapshot, asOf: '2026-02-30' } },
  { ...portfolioFixture(), evaluation: { valid: true, funding: {} } },
])('malformed success response fails shape checks %#', async (body) => {
  await expect(
    fetchPortfolio(signal(), vi.fn<typeof fetch>().mockResolvedValue(response(body))),
  ).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
});
test('unsafe money and mixed snapshot versions fail response checks', async () => {
  const data = portfolioFixture();
  if (!data.evaluation.valid) throw new Error('fixture');
  for (const changed of [
    {
      ...data,
      evaluation: {
        ...data.evaluation,
        funding: { ...data.evaluation.funding, totalSettledCents: Number.MAX_SAFE_INTEGER + 1 },
      },
    },
    { ...data, snapshot: { ...data.snapshot, version: 2 } },
    {
      ...data,
      evaluation: { ...data.evaluation, funding: { ...data.evaluation.funding, accounts: [] } },
    },
  ])
    await expect(
      fetchPortfolio(signal(), vi.fn<typeof fetch>().mockResolvedValue(response(changed))),
    ).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
});
test('valid transport with invalid financial evaluation is preserved for explicit UI handling', async () => {
  const data = {
    ...portfolioFixture(),
    evaluation: {
      valid: false,
      selectionEligibility: 'BLOCKED',
      issues: [{ code: 'MONEY_OVERFLOW', path: 'accounts' }],
    },
  };
  expect(
    await fetchPortfolio(signal(), vi.fn<typeof fetch>().mockResolvedValue(response(data))),
  ).toEqual(data);
});
