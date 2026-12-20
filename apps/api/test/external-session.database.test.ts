import { afterAll, beforeAll, expect, test } from 'vitest';
import { createLocalHostedFixtures } from '../scripts/hosted/local-fixtures.js';
import { createControl, controlPool, digest } from '../src/access/control.js';
import { createInviteAdmin } from '../src/access/admin.js';
import type { Pool } from 'pg';
import { databaseTestUrl } from './database.helpers.js';

const hour = 3_600_000;
const day = 24 * hour;
const deadline = new Date(Date.now() + 10 * day);
let fixture: Awaited<ReturnType<typeof createLocalHostedFixtures>>;
let runtime: Pool;
let operator: Pool;

beforeAll(async () => {
  fixture = await createLocalHostedFixtures(
    databaseTestUrl(),
    deadline,
    ['owner', 'friend-1', 'relay-1'],
    3,
  );
  runtime = controlPool(fixture.control.runtime.href);
  operator = controlPool(fixture.control.adminDb.href);
}, 60_000);

afterAll(async () => {
  await Promise.all([runtime?.end(), operator?.end()]);
  await fixture?.close();
});

test('opt-in external sessions survive inactivity but never extend expiry or revive sessions; owner retains four hours', async () => {
  const admin = createInviteAdmin(operator, deadline);
  const standard = createControl(runtime, deadline);
  const external = createControl(runtime, deadline, 168);
  const issue = async (slot: string, operation: 'ISSUE' | 'REPLACE' = 'ISSUE') =>
    (await admin.change({
      operation,
      slot,
      operator: 'fixture',
      reason: 'External session test',
      expires: deadline,
    }))!;
  const times = async (token: string) =>
    (
      await operator.query<{
        expires_at: Date;
        idle_until: Date;
      }>('SELECT expires_at,idle_until FROM fg_session WHERE digest=$1', [digest(token)])
    ).rows[0]!;
  const dbNow = async () =>
    (await operator.query<{ now: Date }>('SELECT clock_timestamp() AS now')).rows[0]!.now.getTime();

  const started = await dbNow();
  const owner = (await external.redeem((await issue('owner')).code))!;
  const friend = (await external.redeem((await issue('friend-1')).code))!;
  const relay = (await external.redeem((await issue('relay-1')).code))!;
  expect((await times(owner.token)).idle_until.getTime()).toBeLessThanOrEqual(
    (await dbNow()) + 4 * hour,
  );
  expect((await times(owner.token)).idle_until.getTime()).toBeGreaterThanOrEqual(
    started + 4 * hour,
  );
  for (const reviewer of [friend, relay]) {
    const row = await times(reviewer.token);
    expect(row.idle_until).toEqual(row.expires_at);
    expect(row.expires_at.getTime()).toBeGreaterThanOrEqual(started + 7 * day);
    expect(row.expires_at.getTime()).toBeLessThanOrEqual((await dbNow()) + 7 * day);
    expect(await external.authenticate(reviewer.token)).not.toBeNull();
    // Touch cannot extend the seven-day absolute limit.
    expect(await external.authenticate(reviewer.token, true)).not.toBeNull();
    expect(await times(reviewer.token)).toEqual(row);
  }
  // Represent a reviewer returning after a long idle period, without sleeping or a live service.
  await operator.query(
    "UPDATE fg_session SET expires_at=now()+interval '1 day', idle_until=now()+interval '8 hours' WHERE digest=$1",
    [digest(friend.token)],
  );
  const limit = (await times(friend.token)).expires_at;
  expect(await external.authenticate(friend.token, true)).not.toBeNull();
  expect(await times(friend.token)).toEqual({ expires_at: limit, idle_until: limit });

  // Default policy is still four hours and expired rows cannot be revived by enabling the option.
  const oldInvite = await issue('friend-1', 'REPLACE');
  const short = (await standard.redeem(oldInvite.code))!;
  expect(await standard.redeem(oldInvite.code)).toBeNull();
  expect(await external.authenticate(friend.token)).toBeNull();
  expect((await times(short.token)).idle_until.getTime()).toBeLessThanOrEqual(
    (await dbNow()) + 4 * hour,
  );
  await operator.query(
    "UPDATE fg_session SET idle_until=now()-interval '1 second' WHERE digest=$1",
    [digest(short.token)],
  );
  expect(await external.authenticate(short.token, true)).toBeNull();

  // Grant expiry and the configured deployment deadline independently cap sessions.
  await operator.query(
    "UPDATE fg_grant SET expires_at=now()+interval '1 day' WHERE slot='friend-1'",
  );
  const capped = (await external.redeem((await issue('friend-1', 'REPLACE')).code))!;
  const grantEnd = (
    await operator.query<{ expires_at: Date }>(
      "SELECT expires_at FROM fg_grant WHERE slot='friend-1'",
    )
  ).rows[0]!.expires_at;
  expect(await times(capped.token)).toEqual({ expires_at: grantEnd, idle_until: grantEnd });
  const earlierDeadline = new Date(Date.now() + 2 * hour);
  const bounded = createControl(runtime, earlierDeadline, 168);
  const boundedRelay = (await bounded.redeem((await issue('relay-1', 'REPLACE')).code))!;
  expect(await times(boundedRelay.token)).toEqual({
    expires_at: earlierDeadline,
    idle_until: earlierDeadline,
  });
  expect(await external.authenticate(relay.token)).toBeNull();
  await admin.change({
    operation: 'REVOKE',
    slot: 'relay-1',
    operator: 'fixture',
    reason: 'Revocation test',
  });
  expect(await bounded.authenticate(boundedRelay.token, true)).toBeNull();
  expect(await external.authenticate(boundedRelay.token)).toBeNull();
  expect(await external.authenticate(owner.token, true)).not.toBeNull();
  expect((await times(owner.token)).idle_until.getTime()).toBeLessThanOrEqual(
    (await dbNow()) + 4 * hour,
  );
}, 30_000);
