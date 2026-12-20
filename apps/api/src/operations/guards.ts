import { hostedLiveDeadlines } from '@funding-guard/contracts';
import { open } from 'node:fs/promises';
import type { Request, Response } from 'express';
import type { Prisma } from '../generated/prisma/client.js';
import { fail } from '../application/errors.js';

function limiter(now: () => number) {
  const entries = new Map<string, { credit: number; updated: number }>();
  let sweepAt = 0;
  return (key: string, limit: number, interval: number, burst = limit) => {
    const time = now();
    if (time >= sweepAt) {
      sweepAt = time + 10_000;
      for (const [id, entry] of entries) if (time - entry.updated >= 300_000) entries.delete(id);
    }
    const prior = entries.get(key);
    if (!prior && entries.size >= 4096) fail(429, 'RATE_LIMITED');
    const credit = prior
      ? Math.min(burst, prior.credit + ((time - prior.updated) * limit) / interval)
      : burst;
    if (credit < 1) fail(429, 'RATE_LIMITED');
    entries.set(key, { credit: credit - 1, updated: time });
  };
}

function hold(res: Response, release: () => void, horizon: number) {
  // A disconnected client may leave an authorized transaction/provider in flight.
  // Keep its admission until completion or the bounded stale admission horizon.
  const done = () => {
    clearTimeout(timer);
    res.removeListener('finish', done);
    release();
  };
  const timer = setTimeout(done, horizon);
  timer.unref();
  res.once('finish', done);
}

export function publicIngress(
  origin: string,
  proxyIp: string,
  now = performance.now.bind(performance),
  live = false,
) {
  const expected = new URL(origin).host;
  const take = limiter(now);
  const byGrant = new Map<string, number>();
  let active = 0;
  const horizon = (req: Request) =>
    live &&
    req.method === 'POST' &&
    /^\/api\/(?:evidence\/extract|decisions\/[^/]+\/intelligence\/narrative)\/?$/i.test(req.path)
      ? hostedLiveDeadlines.browser + 5_000
      : 105_000;
  return {
    proxyIp,
    start(req: Request, res: Response) {
      const remote = req.socket.remoteAddress?.replace(/^::ffff:/, '');
      if (req.method === 'GET' && req.path === '/health' && remote === '127.0.0.1') return;
      if (remote !== proxyIp || req.get('Host') !== expected || !req.secure)
        fail(421, 'INGRESS_REJECTED');
      if (active >= 24) fail(429, 'RATE_LIMITED');
      if (/^\/api\/session\/redeem\/?$/i.test(req.path)) {
        take('redemption:global', 60, 300_000, 12);
        take('redemption:' + req.ip, 5, 300_000);
      }
      active++;
      hold(
        res,
        () => {
          active--;
        },
        horizon(req),
      );
    },
    authenticated(grant: string, req: Request, res: Response) {
      const activeForGrant = byGrant.get(grant) ?? 0;
      if (activeForGrant >= 4) fail(429, 'RATE_LIMITED');
      if (req.method === 'GET' || req.method === 'HEAD') take('read:' + grant, 60, 60_000, 20);
      else take('write:' + grant, 12, 60_000, 3);
      byGrant.set(grant, activeForGrant + 1);
      hold(
        res,
        () => {
          const remaining = byGrant.get(grant)! - 1;
          if (remaining) byGrant.set(grant, remaining);
          else byGrant.delete(grant);
        },
        horizon(req),
      );
    },
    inference(grant: string) {
      take('ai:' + grant, 2, 60_000);
    },
  };
}

export type Ingress = ReturnType<typeof publicIngress>;
export type StorageGuard = (
  tx: Prisma.TransactionClient,
  businessId: string,
  kind: 'evaluation' | 'evidence' | 'selection',
) => Promise<void>;
export function storageGuard(path: string, now = Date.now): StorageGuard {
  return async (tx, businessId, kind) => {
    let admitted = false;
    try {
      const file = await open(path, 'r');
      try {
        const info = await file.stat();
        if (info.isFile() && info.size <= 128) {
          const { at, allow } = JSON.parse(await file.readFile('utf8')) as {
            at: unknown;
            allow: unknown;
          };
          const time = now();
          admitted =
            allow === true &&
            typeof at === 'number' &&
            Number.isSafeInteger(at) &&
            at <= time &&
            time - at <= 180_000;
        }
      } finally {
        await file.close();
      }
    } catch {
      // Missing, malformed or stale host state closes discretionary writes.
    }
    if (!admitted) fail(503, 'WRITE_CAPACITY_UNAVAILABLE');
    const [usage] = await tx.$queryRaw<
      { size: bigint }[]
    >`SELECT pg_database_size(current_database()) AS size`;
    if (!usage || usage.size >= 134_217_728n) fail(409, 'WRITE_LIMIT_REACHED');
    if (
      kind === 'evaluation' &&
      (await tx.decisionEvaluation.count({ where: { businessId } })) >= 200
    )
      fail(409, 'WRITE_LIMIT_REACHED');
    if (kind === 'evidence' && (await tx.evidence.count({ where: { businessId } })) >= 100)
      fail(409, 'WRITE_LIMIT_REACHED');
  };
}
