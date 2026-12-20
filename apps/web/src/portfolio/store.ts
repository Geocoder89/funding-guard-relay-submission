import type { PortfolioResponse } from '@funding-guard/contracts';
import { ApiError, fetchPortfolio } from '../api/client';
export type PortfolioState =
  | { status: 'loading' }
  | { status: 'ready'; data: PortfolioResponse }
  | { status: 'error'; error: ApiError };

/** One active request, no stale data shown during refresh/failure. */
export function createPortfolioStore(load = fetchPortfolio) {
  let state: PortfolioState = { status: 'loading' };
  let generation = 0;
  let active: AbortController | undefined;
  let activeTimeout: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<() => void>();
  function publish(next: PortfolioState) {
    state = next;
    listeners.forEach((listener) => listener());
  }
  return {
    getSnapshot: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async refresh() {
      const current = ++generation;
      active?.abort();
      clearTimeout(activeTimeout);
      const controller = new AbortController();
      active = controller;
      publish({ status: 'loading' });
      const timeout = setTimeout(() => {
        if (current !== generation) return;
        generation++;
        controller.abort();
        publish({ status: 'error', error: new ApiError('REQUEST_TIMEOUT') });
      }, 15_000);
      activeTimeout = timeout;
      try {
        const data = await load(controller.signal);
        if (current === generation) publish({ status: 'ready', data });
      } catch (error) {
        if (current === generation)
          publish({
            status: 'error',
            error: error instanceof ApiError ? error : new ApiError('NETWORK_ERROR'),
          });
      } finally {
        clearTimeout(timeout);
      }
    },
    cancel() {
      generation++;
      active?.abort();
      clearTimeout(activeTimeout);
    },
  };
}
