import { readFile, writeFile, chown, chmod } from 'node:fs/promises';
import { controlPool, newToken } from '../../src/access/control.js';
import { deploymentDeadline, workspaceCapacity } from '../../src/access/registry.js';
import { createInferenceAdmin } from '../../src/inference/admin.js';
import { createLocalHostedFixtures } from './local-fixtures.js';

async function owned(path: string, uid: number, gid: number, mode: number) {
  await chown(path, uid, gid);
  await chmod(path, mode);
}
async function write(path: string, text: string, uid: number, gid: number) {
  await writeFile(path, text, { mode: 0o600, flag: 'wx' });
  await owned(path, uid, gid, 0o600);
}
const env = (values: Record<string, string>) =>
  Object.entries(values)
    .map(([name, value]) => name + '=' + JSON.stringify(value))
    .join('\n') + '\n';

async function main() {
  if (process.env['FG_REHEARSAL_NETWORK'] !== '1' || process.getuid?.() !== 0)
    throw new Error('Explicit disposable provisioning job required');
  const [flag, slots] = process.argv.slice(2);
  if (flag !== '--slots' || !slots || process.argv.length !== 4)
    throw new Error('Choose explicit slots');
  const deadline = deploymentDeadline(process.env['HOSTED_DEADLINE']);
  const capacity = workspaceCapacity(process.env['HOSTED_MAX_WORKSPACES']);
  if (deadline <= new Date()) throw new Error('Deployment expiry is in the past');
  const selected = slots.split(',');
  const password = (await readFile('/run/rehearsal/password', 'utf8')).trim();
  if (!/^[a-f0-9]{64}$/.test(password)) throw new Error('Expected a generated disposable password');
  const database = new URL('postgresql://postgres@db:5432/funding_guard_m3a_test');
  database.password = password;
  // O_EXCL is deliberately retained after partial failure. A repeat cannot reseed or create a second registry.
  await write('/run/fg-operator/provisioning', 'Disposable project provisioning lock\n', 0, 0);
  const fixture = await createLocalHostedFixtures(database.href, deadline, selected, capacity);
  await fixture.detach();
  for (const [path, uid, gid, mode] of [
    ['/run/fg-api', 10001, 10001, 0o700],
    ['/run/fg-broker', 10002, 10001, 0o700],
    ['/run/fg-operator', 10002, 10001, 0o700],
    ['/run/fg-socket', 10002, 10001, 0o750],
    ['/run/fg-witness', 10002, 10001, 0o700],
    ['/run/fg-tls', 101, 101, 0o700],
  ] as const)
    await owned(path, uid, gid, mode);
  const witness = '/run/fg-witness/state';
  const admin = controlPool(fixture.control.adminDb.href);
  try {
    await createInferenceAdmin(admin, witness).initialize(new Date(), deadline);
  } finally {
    await admin.end();
  }
  await owned(witness, 10002, 10001, 0o700);
  await owned(witness + '/deployment', 10002, 10001, 0o600);
  await write(
    '/run/fg-api/registry.json',
    JSON.stringify(
      Object.fromEntries([...fixture.credentials].map(([key, url]) => [key, url.href])),
    ),
    10001,
    10001,
  );
  await write(
    '/run/fg-api/runtime.env',
    env({
      FUNDING_GUARD_MODE: 'hosted',
      FG_REHEARSAL_NETWORK: '1',
      HOSTED_CONTAINER_BIND: 'private',
      HOSTED_CONTROL_URL: fixture.control.runtime.href,
      HOSTED_DATABASES_FILE: '/run/fg-api/registry.json',
      HOSTED_DEADLINE: deadline.toISOString(),
      HOSTED_MAX_WORKSPACES: String(capacity),
      HOSTED_ORIGIN: 'https://localhost:58443',
      HOSTED_CURSOR_KEY: newToken(),
      EVIDENCE_EXTRACTION_MODE: 'mock',
      FINANCIAL_INTELLIGENCE_V2_MODE: 'mock',
      FINANCIAL_INTELLIGENCE_MODE: 'disabled',
      INFERENCE_BROKER_SOCKET: '/run/fg-socket/broker.sock',
    }),
    10001,
    10001,
  );
  await write(
    '/run/fg-broker/broker.env',
    env({
      FG_REHEARSAL_NETWORK: '1',
      INFERENCE_CONTAINER_FENCE: '1',
      INFERENCE_BROKER_MODE: 'offline-mock',
      INFERENCE_BROKER_DB: fixture.broker.href,
      INFERENCE_BROKER_SOCKET: '/run/fg-socket/broker.sock',
      INFERENCE_WITNESS: witness,
    }),
    10002,
    10001,
  );
  await write(
    '/run/fg-operator/owner.env',
    env({
      HOSTED_CONTROL_ADMIN_URL: fixture.control.adminDb.href,
      HOSTED_DEADLINE: deadline.toISOString(),
      HOSTED_OPERATOR: 'rehearsal-owner',
      INFERENCE_WITNESS: witness,
    }),
    10002,
    10001,
  );
  for (const file of ['cert.pem', 'key.pem'])
    await write('/run/fg-tls/' + file, await readFile('/run/rehearsal/' + file, 'utf8'), 101, 101);
  console.log('Disposable workspace registry, certificates and inference policy initialized.');
}
void main().catch(() => {
  console.error(
    'Rehearsal provisioning failed. Inspect only the dedicated project before retrying.',
  );
  process.exitCode = 1;
});
