import { afterEach, expect, test, vi } from 'vitest';
import { createPortfolioStore } from '../src/portfolio/store';
import { ApiError } from '../src/api/client';
import type { PortfolioResponse } from '@funding-guard/contracts';
import { portfolioFixture } from './portfolio.fixture';
function deferred() {
  let resolve!: (value: PortfolioResponse) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<PortfolioResponse>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
afterEach(() => vi.useRealTimers());
test('initial loading, successful refresh, retry and no retained obsolete data', async () => {
  const load = vi
    .fn()
    .mockResolvedValueOnce(portfolioFixture())
    .mockRejectedValueOnce(new ApiError('DATABASE_UNAVAILABLE', 503, 'trace'))
    .mockResolvedValueOnce(portfolioFixture());
  const store = createPortfolioStore(load);
  const listener = vi.fn();
  const unsubscribe = store.subscribe(listener);
  expect(store.getSnapshot()).toEqual({ status: 'loading' });
  await store.refresh();
  expect(store.getSnapshot().status).toBe('ready');
  const refresh = store.refresh();
  expect(store.getSnapshot()).toEqual({ status: 'loading' });
  await refresh;
  expect(store.getSnapshot()).toMatchObject({
    status: 'error',
    error: { code: 'DATABASE_UNAVAILABLE' },
  });
  expect(store.getSnapshot()).not.toHaveProperty('data');
  await store.refresh();
  expect(store.getSnapshot().status).toBe('ready');
  expect(listener).toHaveBeenCalledTimes(6);
  unsubscribe();
  store.cancel();
});
test.each(['success', 'failure'])(
  'ignores late %s from superseded requests even if abort is ignored',
  async (outcome) => {
    const first = deferred();
    const second = deferred();
    const load = vi
      .fn<(signal: AbortSignal) => Promise<PortfolioResponse>>()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const store = createPortfolioStore(load);
    const a = store.refresh();
    const b = store.refresh();
    expect(load.mock.calls[0]?.[0].aborted).toBe(true);
    const newer = {
      ...portfolioFixture(),
      snapshot: { ...portfolioFixture().snapshot, version: 9 },
    };
    second.resolve(newer);
    await b;
    if (outcome === 'success') first.resolve(portfolioFixture());
    else first.reject(new Error('late failure'));
    await a;
    expect(store.getSnapshot()).toEqual({ status: 'ready', data: newer });
    store.cancel();
  },
);
test('unmount cancellation prevents late updates', async () => {
  const pending = deferred();
  const listener = vi.fn();
  const store = createPortfolioStore(() => pending.promise);
  store.subscribe(listener);
  const work = store.refresh();
  store.cancel();
  pending.resolve(portfolioFixture());
  await work;
  expect(listener).toHaveBeenCalledTimes(1);
  expect(store.getSnapshot()).toEqual({ status: 'loading' });
});
test('timeout stops loading and ignores late results', async () => {
  vi.useFakeTimers();
  const pending = deferred();
  const load = vi
    .fn<(signal: AbortSignal) => Promise<PortfolioResponse>>()
    .mockReturnValue(pending.promise);
  const store = createPortfolioStore(load);
  const work = store.refresh();
  await vi.advanceTimersByTimeAsync(15_000);
  expect(store.getSnapshot()).toMatchObject({
    status: 'error',
    error: { code: 'REQUEST_TIMEOUT' },
  });
  expect(load.mock.calls[0]?.[0].aborted).toBe(true);
  pending.resolve(portfolioFixture());
  await work;
  expect(store.getSnapshot().status).toBe('error');
  store.cancel();
});

test('cancelling releases the timeout even when a loader ignores abort', async () => {
  vi.useFakeTimers();
  const pending = deferred();
  const store = createPortfolioStore(() => pending.promise);
  const work = store.refresh();
  expect(vi.getTimerCount()).toBe(1);
  store.cancel();
  expect(vi.getTimerCount()).toBe(0);
  pending.resolve(portfolioFixture());
  await work;
});
