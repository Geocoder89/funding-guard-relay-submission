import { once } from 'node:events';
import { request } from 'node:http';
import express from 'express';
import type { ErrorRequestHandler } from 'express';
import { expect, test } from 'vitest';
import { publicIngress } from '../src/operations/guards.js';
import { ApplicationError } from '../src/application/errors.js';

const host = 'offline.invalid';
async function publicServer(use: (url: string) => Promise<void>, now?: () => number) {
  const app = express();
  const guard = publicIngress('https://' + host, '127.0.0.1', now);
  app.set('trust proxy', guard.proxyIp);
  app.use((req, res, next) => {
    guard.start(req, res);
    next();
  });
  app.use(express.json({ limit: '64kb', inflate: false }));
  app.post('/api/session/redeem', (_req, res) => {
    res.json({ accepted: true });
  });
  app.post('/api/decisions/explain', (req, res) => {
    guard.authenticated('same-grant', req, res);
    guard.inference('same-grant');
    res.json({ accepted: true });
  });
  app.get('/api/portfolio', (req, res) => {
    guard.authenticated('same-grant', req, res);
    res.json({ accepted: true });
  });
  const errors: ErrorRequestHandler = (error: unknown, _req, res, next) => {
    if (res.headersSent) return next(error);
    if (error instanceof ApplicationError) res.status(error.status).json({ code: error.code });
    else res.status(413).end();
  };
  app.use(errors);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    await use('http://127.0.0.1:' + (server.address() as { port: number }).port);
  } finally {
    await new Promise<void>((done) => server.close(() => done()));
  }
}
const headers = {
  Host: host,
  'X-Forwarded-Proto': 'https',
  'X-Forwarded-For': '192.0.2.7',
  'Content-Type': 'application/json',
};

function call(
  url: string,
  options: { headers: Record<string, string>; method?: string; body?: string },
) {
  return new Promise<{ status: number | undefined }>((resolve, reject) => {
    const req = request(
      url,
      {
        ...options,
        headers: {
          ...options.headers,
          ...(options.body ? { 'Content-Length': String(Buffer.byteLength(options.body)) } : {}),
        },
      },
      (response) => {
        response.resume();
        response.once('end', () => resolve({ status: response.statusCode }));
      },
    );
    req.once('error', reject);
    req.end(options.body);
  });
}
test('deployed ingress rejects host and protocol mismatches plus oversized bodies', async () => {
  await publicServer(async (url) => {
    const send = (extra = {}, body = '{}') =>
      call(url + '/api/session/redeem', {
        method: 'POST',
        headers: { ...headers, ...extra },
        body,
      });
    expect((await send({ Host: 'other.invalid' })).status).toBe(421);
    expect((await send({ 'X-Forwarded-Proto': 'http' })).status).toBe(421);
    expect((await send({}, JSON.stringify({ code: 'x'.repeat(66000) }))).status).toBe(413);
  });
});

test('redemption has an address limit and an independent deployment backstop', async () => {
  let time = 0;
  await publicServer(
    async (url) => {
      const send = (ip: string) =>
        call(url + '/api/session/redeem', {
          method: 'POST',
          headers: { ...headers, 'X-Forwarded-For': ip },
          body: '{}',
        });
      for (let i = 0; i < 5; i++) expect((await send('192.0.2.7')).status).toBe(200);
      expect((await send('192.0.2.7')).status).toBe(429);
      for (let i = 10; i < 16; i++) expect((await send('192.0.2.' + i)).status).toBe(200);
      expect((await send('192.0.2.99')).status).toBe(429);
      time += 300001;
      expect((await send('192.0.2.7')).status).toBe(200);
    },
    () => time,
  );
});

test('authenticated inference and reads retain stable grant limits across changing client addresses', async () => {
  await publicServer(
    async (url) => {
      const ai = (ip: string) =>
        call(url + '/api/decisions/explain', {
          method: 'POST',
          headers: { ...headers, 'X-Forwarded-For': ip },
          body: '{}',
        });
      expect((await ai('192.0.2.7')).status).toBe(200);
      expect((await ai('192.0.2.8')).status).toBe(200);
      expect((await ai('192.0.2.9')).status).toBe(429);
      for (let i = 0; i < 20; i++)
        expect((await call(url + '/api/portfolio', { headers })).status).toBe(200);
      expect((await call(url + '/api/portfolio', { headers })).status).toBe(429);
    },
    () => 0,
  );
});
