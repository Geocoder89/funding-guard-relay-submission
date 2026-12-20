import type { IntelligenceFallbackReason } from '@funding-guard/contracts';

type WorkResult<T extends object> = T | IntelligenceFallbackReason;

// Production shares one coordinator across protocol versions. Every caller
// supplies a key containing the protocol and the validated result's context.
export function createIntelligenceWork() {
  const cache = new Map<string, { value: object; expires: number }>();
  const pending = new Map<string, Promise<WorkResult<object>>>();
  let occupied = false;
  return {
    invalidate(key: string) {
      cache.delete(key);
    },
    async run<T extends object>(
      key: string,
      now: () => number,
      deadlineMs: number,
      fresh: () => Promise<unknown>,
      load: (signal: AbortSignal) => Promise<WorkResult<T>>,
      observeReuse?: () => void,
    ): Promise<WorkResult<T>> {
      const cached = cache.get(key);
      if (cached && cached.expires > now()) {
        observeReuse?.();
        return cached.value as T;
      }
      cache.delete(key);
      const existing = pending.get(key);
      if (existing) {
        observeReuse?.();
        return existing as Promise<WorkResult<T>>;
      }
      if (occupied) return 'PROVIDER_BUSY';
      occupied = true;
      const controller = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const sent = Promise.resolve()
        .then(() => load(controller.signal))
        .finally(() => {
          occupied = false;
        });
      const work = (async () => {
        try {
          const result = await Promise.race([
            sent,
            new Promise<IntelligenceFallbackReason>((resolve) => {
              timer = setTimeout(() => {
                resolve('PROVIDER_TIMEOUT');
                controller.abort();
              }, deadlineMs);
            }),
          ]);
          if (typeof result !== 'string') {
            await fresh();
            cache.set(key, { value: result, expires: now() + 600_000 });
            if (cache.size > 64) cache.delete(cache.keys().next().value!);
          }
          return result;
        } finally {
          clearTimeout(timer);
          pending.delete(key);
        }
      })();
      pending.set(key, work);
      return work;
    },
  };
}
