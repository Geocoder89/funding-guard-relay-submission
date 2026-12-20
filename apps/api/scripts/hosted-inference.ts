import { isAbsolute } from 'node:path';
import { controlPool } from '../src/access/control.js';
import { databaseTarget, deploymentDeadline } from '../src/access/registry.js';
import { createInferenceAdmin } from '../src/inference/admin.js';
import { uuid } from '../src/inference/policy.js';

async function main() {
  const env = process.env;
  const db = databaseTarget(env['HOSTED_CONTROL_ADMIN_URL']);
  const witness = env['INFERENCE_WITNESS'];
  if (
    !witness ||
    !isAbsolute(witness) ||
    !(
      ['127.0.0.1', 'localhost', '[::1]'].includes(db.hostname) ||
      (process.env['FG_REHEARSAL_NETWORK'] === '1' && db.hostname === 'db')
    ) ||
    !/^\/fg72b_[a-f0-9]{16}_control$/.test(db.pathname)
  )
    throw new Error('Local disposable inference configuration required');
  const pool = controlPool(db.href);
  try {
    const admin = createInferenceAdmin(pool, witness);
    const [op, ...args] = process.argv.slice(2);
    if (op === 'inspect' && !args.length)
      console.log(JSON.stringify(await admin.inspect(), null, 2));
    else if (op === 'expenditure' && !args.length)
      console.log(JSON.stringify((await admin.inspect()).expenditure, null, 2));
    else if (op === 'initialize' && args.length === 2) {
      const ends = deploymentDeadline(args[1]);
      if (ends > deploymentDeadline(env['HOSTED_DEADLINE']))
        throw new Error('Deployment end exceeds access approval');
      await admin.initialize(deploymentDeadline(args[0]), ends);
    } else if (
      op === 'allocate' &&
      args.length === 2 &&
      (args[0] === 'base' || args[0] === 'expansion')
    ) {
      await admin.allocate(args[1]!, args[0]);
    } else if (
      op === 'allocate' &&
      args.length === 3 &&
      args[0] === 'contingency' &&
      /^[1-9]\d*$/.test(args[2]!)
    ) {
      await admin.allocate(args[1]!, 'contingency', Number(args[2]));
    } else if (op === 'reassign' && args.length === 3 && /^[1-9]\d*$/.test(args[2]!)) {
      await admin.reassign(args[0]!, args[1]!, Number(args[2]));
    } else if (op === 'cancel-unsent' && args.length === 1) await admin.cancel(uuid.parse(args[0]));
    else if (op === 'recover-dead' && args.length === 1)
      await admin.recoverDead(uuid.parse(args[0]));
    else if (op === 'quarantine-fenced-container' && args.length === 2)
      await admin.recoverDead(uuid.parse(args[0]), args[1]);
    else if (op === 'suspend' && !args.length) await admin.suspend('OPERATOR_SUSPENSION');
    else if (op === 'quarantine-restore' && !args.length) await admin.suspend('RESTORE_QUARANTINE');
    else throw new Error('Invalid inference administration arguments');
  } finally {
    await pool.end();
  }
}

void main().catch(() => {
  console.error(
    'Inference administration failed. Check the local deployment, arguments or current state.',
  );
  process.exitCode = 1;
});
