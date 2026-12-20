import { mkdir, writeFile, unlink, rename } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { resolve } from 'node:path';
import { deploymentDeadline, workspaceCapacity } from '../src/access/registry.js';
import { newToken } from '../src/access/control.js';
import { createLocalHostedFixtures } from './hosted/local-fixtures.js';

async function main() {
  const url = process.env['DATABASE_TEST_URL'];
  if (!url || process.env['HOSTED_LOCAL_DISPOSABLE'] !== 'yes')
    throw new Error('Explicit local disposable fixture authorization is required');
  const deadline = deploymentDeadline(process.env['HOSTED_DEADLINE']);
  if (deadline <= new Date()) throw new Error('The deployment window has ended');
  const root = resolve('.cache');
  await mkdir(root, { recursive: true });
  const [flag, requested, extra] = process.argv.slice(2);
  if (flag !== '--slots' || !requested || extra) throw new Error('Explicit --slots is required');
  const capacity = workspaceCapacity(process.env['HOSTED_MAX_WORKSPACES']);
  const fixture = await createLocalHostedFixtures(url, deadline, requested.split(','), capacity);
  const registryPath = resolve(root, `${fixture.prefix}.json`);
  const adminEnv = resolve(root, `${fixture.prefix}-operator.env`);
  const brokerEnv = resolve(root, `${fixture.prefix}-broker.env`);
  const runtimeEnv = resolve(root, `${fixture.prefix}-runtime.env`);
  const files: string[] = [];
  try {
    async function save(file: string, body: string) {
      await writeFile(file, body, { flag: 'wx', mode: 0o600 });
      files.push(file);
    }
    const env = (values: Record<string, string>) =>
      Object.entries(values)
        .map(([name, value]) => `${name}=${JSON.stringify(value)}`)
        .join('\n') + '\n';
    const registryBody = () =>
      JSON.stringify(
        Object.fromEntries([...fixture.credentials].map(([key, url]) => [key, url.href])),
      );
    await save(registryPath, registryBody());
    await save(
      adminEnv,
      env({
        HOSTED_CONTROL_ADMIN_URL: fixture.control.adminDb.href,
        HOSTED_DEADLINE: deadline.toISOString(),
        HOSTED_OPERATOR: 'local-owner',
      }),
    );
    await save(
      brokerEnv,
      env({
        INFERENCE_BROKER_MODE: 'offline-mock',
        INFERENCE_BROKER_DB: fixture.broker.href,
      }),
    );
    await save(
      runtimeEnv,
      env({
        FUNDING_GUARD_MODE: 'hosted',
        HOSTED_CONTROL_URL: fixture.control.runtime.href,
        HOSTED_DATABASES_FILE: registryPath,
        HOSTED_MAX_WORKSPACES: String(capacity),
        HOSTED_DEADLINE: deadline.toISOString(),
        HOSTED_CURSOR_KEY: newToken(),
        HOSTED_ORIGIN: 'https://localhost:5443',
        EVIDENCE_EXTRACTION_MODE: 'disabled',
        FINANCIAL_INTELLIGENCE_MODE: 'disabled',
        FINANCIAL_INTELLIGENCE_V2_MODE: 'disabled',
      }),
    );
    console.log(
      `Fixture ready. Runtime file: ${runtimeEnv}\nOperator file: ${adminEnv}\nBroker file: ${brokerEnv}\nStop this process after the API to clean up this fixture.`,
    );
    const terminal =
      process.stdin.isTTY && process.stdout.isTTY
        ? createInterface({ input: process.stdin, output: process.stdout, terminal: true })
        : null;
    let pending: Promise<void> | undefined;
    if (terminal)
      console.log('With the API stopped, use add SLOT to provision another approved workspace.');
    terminal?.on('line', (line) => {
      const match = /^add (\S+)$/.exec(line);
      if (!match || pending) {
        console.error('Use add SLOT when no provisioning is in progress.');
        return;
      }
      pending = (async () => {
        await fixture.add(match[1]!);
        const next = `${registryPath}.next`;
        await writeFile(next, registryBody(), { mode: 0o600, flag: 'wx' });
        try {
          await rename(next, registryPath);
        } catch (error) {
          await unlink(next);
          throw error;
        }
        console.log('Workspace added. Restart the hosted API before issuing its invitation.');
      })()
        .catch(() =>
          console.error(
            'Workspace addition failed. Verify the isolated fixture before restarting.',
          ),
        )
        .finally(() => {
          pending = undefined;
        });
    });
    await new Promise<void>((done) => {
      process.once('SIGINT', done);
      process.once('SIGTERM', done);
      terminal?.once('SIGINT', done);
    });
    terminal?.close();
    await pending;
  } finally {
    try {
      await fixture.close();
    } finally {
      await Promise.all(files.map((file) => unlink(file)));
    }
  }
}
void main().catch(() => {
  console.error(
    'Local hosted fixture setup or cleanup failed. Inspect the isolated cluster using owner access.',
  );
  process.exitCode = 1;
});
