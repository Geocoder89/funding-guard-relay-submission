import { controlPool } from '../../src/access/control.js';
import { listenBroker, closeBroker, mockTransport } from '../../src/inference/broker.js';
import { createInferenceLedger } from '../../src/inference/ledger.js';
import { mockCostBound } from '../../src/inference/policy.js';

const [socket, witness, mode] = process.argv.slice(2);
const pool = controlPool(process.env['INFERENCE_BROKER_DB']!);
const ledger = createInferenceLedger(pool, witness!, mockCostBound);
const server = await listenBroker(socket!, ledger, async (payload, command, signal) => {
  process.stdout.write('dispatch\n');
  if (mode === 'pause') await new Promise(() => {});
  return mockTransport(payload, command, signal);
});
process.stdout.write('ready\n');
await new Promise<void>((done) => process.once('SIGTERM', done));
await closeBroker(server, socket!);
await pool.end();
