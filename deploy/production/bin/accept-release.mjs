#!/usr/bin/env node
import assert from 'node:assert/strict';
import console from 'node:console';
import { readFileSync, fstatSync } from 'node:fs';
import process from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const { fetch, AbortSignal } = globalThis;

export async function verifyRelease(
  hostname,
  invitation,
  transport = fetch,
  waitForWriteCredit = () => {},
) {
  assert.match(hostname ?? '', /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/);
  const origin = 'https://' + hostname;
  const request = (path, init = {}) =>
    transport(origin + path, { ...init, redirect: 'manual', signal: AbortSignal.timeout(15_000) });
  const redirect = await transport('http://' + hostname + '/', {
    redirect: 'manual',
    signal: AbortSignal.timeout(10_000),
  });
  assert.equal(redirect.status, 308);
  assert.equal(redirect.headers.get('location'), origin + '/');
  const home = await request('/');
  assert.equal(home.status, 200);
  const html = await home.text();
  const script = html.match(/<script[^>]+src="(\/assets\/[A-Za-z0-9_.-]+\.js)"/)?.[1];
  assert.ok(script);
  const asset = await request(script);
  assert.equal(asset.status, 200);
  assert.match(asset.headers.get('content-type') ?? '', /javascript/);
  assert.ok((await asset.arrayBuffer()).byteLength > 1000);
  assert.equal((await request('/api/portfolio')).status, 401);

  const code = invitation();
  assert.ok(code.length > 0 && code.length < 128);
  const headers = { Origin: origin, 'Content-Type': 'application/json' };
  const redemption = await request('/api/session/redeem', {
    method: 'POST',
    headers,
    body: JSON.stringify({ code }),
  });
  assert.equal(redemption.status, 200);
  const rawCookie = redemption.headers.get('set-cookie') ?? '';
  assert.match(rawCookie, /; Secure\b/i);
  assert.match(rawCookie, /; HttpOnly\b/i);
  const { session, mode } = await redemption.json();
  assert.equal(mode, 'hosted');
  assert.ok(session?.context && session?.csrf);
  headers.Cookie = rawCookie.split(';')[0];
  headers['X-Workspace-Context'] = session.context;
  headers['X-CSRF-Token'] = session.csrf;
  const result = await request('/api/portfolio', { headers });
  assert.equal(result.status, 200);
  const portfolio = await result.json();
  assert.equal(portfolio.extractionMode, 'DISABLED');
  assert.equal(portfolio.snapshot.version, 1);
  assert.equal(
    portfolio.snapshot.obligations.find((bill) => bill.id === 'bill-a')?.outstandingAmountCents,
    800_000,
  );

  const draft = {
    transfers: [{ sourceAccountId: 'A', destinationAccountId: 'B', amountCents: 400_000 }],
    alternativeDestinationAccountId: 'B',
  };
  const evaluate = async () => {
    const evaluated = await request('/api/decisions/evaluate', {
      method: 'POST',
      headers,
      body: JSON.stringify(draft),
    });
    assert.equal(evaluated.status, 201);
    const saved = await evaluated.json();
    assert.equal(saved.snapshotVersion, 1);
    assert.equal(saved.results.original.valid, true);
    assert.equal(saved.results.alternatives.targetGapCents, 400_000);
    return saved;
  };
  const saved = await evaluate();
  assert.deepEqual((await evaluate()).results, saved.results);
  const narrativePath =
    '/api/decisions/' + encodeURIComponent(saved.id) + '/intelligence/narrative';
  for (const mode of ['BASELINE', 'EXPLAIN']) {
    if (mode === 'EXPLAIN') await waitForWriteCredit();
    const explanation = await request(narrativePath, {
      method: 'POST',
      headers,
      body: JSON.stringify({ mode, expectedSnapshotVersion: 1 }),
    });
    assert.equal(explanation.status, 200);
    assert.match(explanation.headers.get('content-type') ?? '', /^application\/json\b/);
    assert.equal(explanation.headers.get('cache-control'), 'no-store');
    assert.equal(explanation.headers.has('X-Funding-Guard-Inference'), false);
    const narrative = await explanation.json();
    assert.equal(narrative.decisionId, saved.id);
    assert.equal(narrative.snapshotVersion, 1);
    assert.equal(narrative.origin, 'DETERMINISTIC');
    assert.equal(narrative.fallbackReason, mode === 'EXPLAIN' ? 'PROVIDER_DISABLED' : null);
  }
}

async function main() {
  const [hostname] = process.argv.slice(2);
  assert.equal(process.argv.length, 3);
  assert.equal(process.env.NODE_TLS_REJECT_UNAUTHORIZED, undefined);
  await verifyRelease(
    hostname,
    () => {
      const source = fstatSync(0);
      assert.ok(source.isFile() && (source.mode & 0o077) === 0 && source.size <= 256);
      return readFileSync(0, 'utf8').trim();
    },
    fetch,
    () => delay(5_050),
  );
  console.log(
    'HTTPS, compiled assets, authentication, fixture, storage-admitted evaluation and disabled inference checks passed.',
  );
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch(() => {
    // Request data may include an invitation, cookie, or financial response.
    console.error('Production release acceptance failed.');
    process.exitCode = 1;
  });
}
