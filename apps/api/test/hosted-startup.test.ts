import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect, test } from 'vitest';
import { hostedConfig, workspaceCapacity } from '../src/access/registry.js';
import { newToken } from '../src/access/control.js';

test.each(['', '0', '-1', 'Infinity'])(
  'requires an explicit valid workspace capacity: %s',
  (capacity) => {
    expect(() => workspaceCapacity(capacity)).toThrow('workspace limit');
  },
);
test('requires canonical HTTPS and accepts an explicit capacity independently of group sizes', () => {
  const env = {
    HOSTED_ORIGIN: 'https://localhost:5443',
    HOSTED_CURSOR_KEY: newToken(),
    HOSTED_DATABASES_FILE: 'private.json',
    HOSTED_CONTROL_URL: 'postgresql://synthetic:synthetic@127.0.0.1/control',
    HOSTED_DEADLINE: '2030-01-01T00:00:00Z',
    HOSTED_MAX_WORKSPACES: '8',
  };
  expect(hostedConfig(env).capacity).toBe(8);
  expect(hostedConfig(env).externalIdleHours).toBe(4);
  expect(
    hostedConfig({ ...env, HOSTED_EXTERNAL_SESSION_IDLE_HOURS: '168' }).externalIdleHours,
  ).toBe(168);
  for (const invalid of ['', '24', '169', '0', 'true', '168.0', ' 168'])
    expect(() => hostedConfig({ ...env, HOSTED_EXTERNAL_SESSION_IDLE_HOURS: invalid })).toThrow(
      'inactivity limit',
    );
  expect(() => hostedConfig({ ...env, HOSTED_ORIGIN: 'http://localhost:5443' })).toThrow('HTTPS');
});
test.each([
  [{}, 'Server startup configuration unavailable'],
  [
    { NODE_ENV: 'production', FUNDING_GUARD_MODE: undefined },
    'Server startup configuration unavailable',
  ],
  [
    {
      NODE_ENV: 'production',
      FUNDING_GUARD_MODE: 'development',
      DATABASE_URL: 'postgresql://synthetic:synthetic@127.0.0.1:1/synthetic',
    },
    'Production requires hosted authentication',
  ],
  [{ EVIDENCE_EXTRACTION_MODE: 'bedrock' }, 'Hosted mode supports disabled or mock providers only'],
  [
    { FINANCIAL_INTELLIGENCE_V2_MODE: 'bedrock' },
    'Hosted mode supports disabled or mock providers only',
  ],
] as const)(
  'hosted server closes without listening on invalid configuration %o',
  async (overrides, error) => {
    const entry = fileURLToPath(new URL('../src/server.ts', import.meta.url));
    const run = promisify(execFile)(
      process.execPath,
      ['--conditions=funding-guard-source', '--import', 'tsx', entry],
      {
        env: { PATH: process.env['PATH'], FUNDING_GUARD_MODE: 'hosted', ...overrides },
        timeout: 4000,
      },
    );
    await expect(run).rejects.toMatchObject({
      code: 1,
      stdout: '',
      stderr: expect.stringContaining(error),
    });
  },
);
