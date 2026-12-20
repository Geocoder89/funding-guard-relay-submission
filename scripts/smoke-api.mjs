import { spawn } from 'node:child_process';
import { once } from 'node:events';
import process from 'node:process';
import { setTimeout, clearTimeout } from 'node:timers';
import assert from 'node:assert/strict';
// Plain Node executes compiled JS and the workspace dist exports, without tsx or custom conditions.
const child = spawn(process.execPath, ['apps/api/dist/server.js'], {
  env: {
    ...process.env,
    NODE_OPTIONS: '',
    NODE_ENV: 'test',
    FUNDING_GUARD_MODE: 'development',
    EVIDENCE_EXTRACTION_MODE: 'disabled',
    FINANCIAL_INTELLIGENCE_MODE: 'disabled',
    FINANCIAL_INTELLIGENCE_V2_MODE: 'disabled',
    PORT: '0',
    DATABASE_URL:
      process.env.DATABASE_URL ?? 'postgresql://synthetic:synthetic@127.0.0.1:1/synthetic',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const exited = once(child, 'exit');
const timeout = setTimeout(() => child.kill('SIGKILL'), 15000);
let output = '';
try {
  const port = await new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('exit', () => reject(new Error('Server exited before listening')));
    child.stdout.on('data', (chunk) => {
      output += chunk.toString();
      for (const line of output.split('\n')) {
        try {
          const event = JSON.parse(line);
          if (event.operation === 'LISTEN') resolve(event.port);
        } catch {
          /* Wait for a complete JSON line. */
        }
      }
    });
  });
  const response = await fetch(`http://127.0.0.1:${port}/health`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: 'ok' });
  child.kill('SIGTERM');
  const [code, signal] = await exited;
  assert.equal(code, 0);
  assert.equal(signal, null);
  process.stdout.write('Compiled backend liveness and graceful shutdown passed.\n');
} finally {
  clearTimeout(timeout);
  if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
}
