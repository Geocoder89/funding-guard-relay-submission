import { lstat } from 'node:fs/promises';
import { liveTransport, runtimeDispatcher, temporaryBrokerCredentials } from './live.js';
import { readApprovedRisk } from './risk.js';
import { databaseTarget } from '../access/registry.js';
import { controlPool } from '../access/control.js';
import { listenBroker, closeBroker } from './broker.js';
import { createInferenceLedger, verifyLiveStartup } from './ledger.js';
import { mockCostBound } from './policy.js';

async function main() {
  const env = process.env;
  const socket = env['INFERENCE_BROKER_SOCKET'];
  const witness = env['INFERENCE_WITNESS'];
  const db = databaseTarget(env['INFERENCE_BROKER_DB']);
  const local =
    env['INFERENCE_BROKER_MODE'] === 'offline-mock' &&
    (['127.0.0.1', 'localhost', '[::1]'].includes(db.hostname) ||
      (env['FG_REHEARSAL_NETWORK'] === '1' && db.hostname === 'db')) &&
    /^\/fg72b_[a-f0-9]{16}_control$/.test(db.pathname);
  const host =
    ['offline-host-mock', 'live-host'].includes(env['INFERENCE_BROKER_MODE'] ?? '') &&
    db.host === '172.30.74.2:5432' &&
    /^\/fg_[a-z0-9_]+_control$/.test(db.pathname) &&
    socket === '/run/funding-guard-broker/inference.sock' &&
    witness === '/var/lib/funding-guard-witness/state';
  if (
    (!local && !host) ||
    !socket ||
    !witness ||
    db.username !== db.pathname.slice(1).replace(/_control$/, '_broker_runtime')
  )
    throw new Error('Approved broker configuration required');
  const pool = controlPool(db.href);
  try {
    const isLive = env['INFERENCE_BROKER_MODE'] === 'live-host';
    const approvalPath = '/etc/funding-guard/live-risk-approval.json';
    const sessionPath = '/run/funding-guard-live-credentials/session.json';
    const enablePath = '/etc/funding-guard/live.enabled';
    const enabled = async () => {
      const file = await lstat(enablePath);
      return file.isFile() && file.uid === 0 && (file.mode & 0o777) === 0o600;
    };
    const approval = isLive ? await readApprovedRisk(approvalPath) : undefined;
    if (
      approval &&
      (env['AWS_EC2_METADATA_DISABLED'] !== 'true' ||
        !(await enabled()) ||
        approval.data.accountId !== env['FG_ACCOUNT_ID'] ||
        Date.now() < Date.parse(approval.data.startsAt) ||
        Date.now() >= Date.parse(approval.data.expiresAt))
    )
      throw new Error('A current approved host risk policy is required');
    if (approval) {
      await temporaryBrokerCredentials(sessionPath);
      await verifyLiveStartup(pool, witness, approval);
    }
    const ledger = createInferenceLedger(
      pool,
      witness,
      approval
        ? {
            kind: 'estimated-risk',
            approval,
            stillApproved: async () => {
              if (
                !(await enabled()) ||
                (await readApprovedRisk(approvalPath)).digest !== approval.digest
              )
                return false;
              await temporaryBrokerCredentials(sessionPath);
              return true;
            },
          }
        : mockCostBound,
    );
    const transport = approval
      ? liveTransport(runtimeDispatcher(() => temporaryBrokerCredentials(sessionPath)))
      : undefined;
    const server = await listenBroker(socket, ledger, transport);
    process.stdout.write(
      approval ? 'Governed live host broker ready.\n' : 'Offline mock broker ready.\n',
    );
    await new Promise<void>((done) => {
      process.once('SIGINT', done);
      process.once('SIGTERM', done);
    });
    await closeBroker(server, socket);
  } finally {
    await pool.end();
  }
}

void main().catch(() => {
  process.stderr.write('Inference broker unavailable.\n');
  process.exitCode = 1;
});
