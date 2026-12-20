import type { IntelligenceResponse } from '@funding-guard/contracts';
import { ApiError } from '../api/client';

export type IntelligenceState<T = IntelligenceResponse> =
  | { phase: 'idle' | 'loading' }
  | { phase: 'ready'; response: T }
  | { phase: 'error'; error: ApiError };

export function createIntelligenceRequest<T>(
  load: (signal: AbortSignal) => Promise<T>,
  deadline: number | (() => number) = 35_000,
) {
  let state: IntelligenceState<T> = { phase: 'idle' };
  let active: AbortController | undefined;
  const listeners = new Set<() => void>();
  function update(next: IntelligenceState<T>) {
    state = next;
    for (const notify of listeners) notify();
  }
  return {
    getSnapshot: () => state,
    subscribe(notify: () => void) {
      listeners.add(notify);
      return () => {
        listeners.delete(notify);
      };
    },
    cancel() {
      const previous = active;
      active = undefined;
      previous?.abort();
      update({ phase: 'idle' });
    },
    async request() {
      if (active) return;
      const controller = new AbortController();
      active = controller;
      update({ phase: 'loading' });
      const timeout = setTimeout(
        () => {
          if (active !== controller) return;
          active = undefined;
          controller.abort();
          update({ phase: 'error', error: new ApiError('INTELLIGENCE_REQUEST_TIMEOUT') });
        },
        typeof deadline === 'function' ? deadline() : deadline,
      );
      controller.signal.addEventListener('abort', () => clearTimeout(timeout), { once: true });
      try {
        const response = await load(controller.signal);
        if (active === controller) update({ phase: 'ready', response });
      } catch (error) {
        if (active === controller)
          update({
            phase: 'error',
            error: error instanceof ApiError ? error : new ApiError('NETWORK_ERROR'),
          });
      } finally {
        clearTimeout(timeout);
        if (active === controller) active = undefined;
      }
    },
  };
}
