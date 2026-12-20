import type { HistoryResponse } from '@funding-guard/contracts';
import type { Cursor } from '../api/evidence';
import { ApiError } from '../api/client';
export interface PageState<T> {
  items: T[];
  next: Cursor | null;
  busy: boolean;
  loaded: boolean;
  error: ApiError | null;
}
export async function boundedRead<T>(
  run: (signal: AbortSignal) => Promise<T>,
  outer?: AbortSignal,
  timeoutMs = 15000,
): Promise<T> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  outer?.addEventListener('abort', abort, { once: true });
  if (outer?.aborted) controller.abort();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      run(controller.signal),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new ApiError('REQUEST_TIMEOUT'));
          controller.abort();
        }, timeoutMs);
        controller.signal.addEventListener(
          'abort',
          () => reject(new ApiError('REQUEST_CANCELLED')),
          { once: true },
        );
        if (controller.signal.aborted) reject(new ApiError('REQUEST_CANCELLED'));
      }),
    ]);
  } finally {
    clearTimeout(timer);
    outer?.removeEventListener('abort', abort);
  }
}
export function createPageStore<T>(
  load: (cursor: Cursor | null, signal: AbortSignal) => Promise<HistoryResponse<T>>,
  identity: (item: T) => string,
) {
  let state: PageState<T> = { items: [], next: null, busy: false, loaded: false, error: null };
  let generation = 0;
  let active: AbortController | undefined;
  const listeners = new Set<() => void>();
  const publish = (patch: Partial<PageState<T>>) => {
    state = { ...state, ...patch };
    listeners.forEach((l) => l());
  };
  async function read(refresh: boolean) {
    if (state.busy && !refresh) return;
    if (!refresh && (!state.loaded || state.next === null)) return;
    const cursor = refresh ? null : state.next;
    const current = ++generation;
    active?.abort();
    const controller = new AbortController();
    active = controller;
    publish({
      busy: true,
      error: null,
      ...(refresh ? { items: [], next: null, loaded: false } : {}),
    });
    try {
      const page = await boundedRead((signal) => load(cursor, signal), controller.signal);
      if (current !== generation) return;
      if (
        page.next &&
        cursor &&
        page.next.beforeAt === cursor.beforeAt &&
        page.next.beforeId === cursor.beforeId
      )
        throw new ApiError('INVALID_RESPONSE');
      const prior = refresh ? [] : state.items;
      const ids = new Set(prior.map(identity));
      publish({
        items: [...prior, ...page.items.filter((x) => !ids.has(identity(x)))],
        next: page.next,
        loaded: true,
      });
    } catch (error) {
      if (current === generation)
        publish({ error: error instanceof ApiError ? error : new ApiError('NETWORK_ERROR') });
    } finally {
      if (current === generation) publish({ busy: false });
    }
  }
  return {
    getSnapshot: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    refresh: () => read(true),
    more: () => read(false),
    cancel() {
      generation++;
      active?.abort();
      publish({ busy: false });
    },
  };
}

export interface DetailState<T> {
  detail: T | null;
  id: string | null;
  busy: boolean;
  error: ApiError | null;
}
/** A cleared or superseded history read cannot restore detail, loading or error state. */
export function createDetailStore<T>(load: (id: string, signal: AbortSignal) => Promise<T>) {
  let state: DetailState<T> = { detail: null, id: null, busy: false, error: null };
  let generation = 0;
  let active: AbortController | undefined;
  const listeners = new Set<() => void>();
  const publish = (patch: Partial<DetailState<T>>) => {
    state = { ...state, ...patch };
    listeners.forEach((l) => l());
  };
  return {
    getSnapshot: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    clear() {
      generation++;
      active?.abort();
      publish({ detail: null, id: null, busy: false, error: null });
    },
    async open(id: string) {
      const current = ++generation;
      active?.abort();
      const controller = new AbortController();
      active = controller;
      publish({ detail: null, id, busy: true, error: null });
      try {
        const detail = await boundedRead((signal) => load(id, signal), controller.signal);
        if (current === generation) publish({ detail });
      } catch (error) {
        if (current === generation)
          publish({ error: error instanceof ApiError ? error : new ApiError('NETWORK_ERROR') });
      } finally {
        if (current === generation) publish({ busy: false });
      }
    },
  };
}
