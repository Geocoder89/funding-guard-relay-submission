import { readApprovedRisk, riskBuckets } from '../../src/inference/risk.js';
import type { RiskBucket } from '../../src/inference/risk.js';
import { createInviteAdmin, slotPattern } from '../../src/access/admin.js';
import { controlPool } from '../../src/access/control.js';
import { databaseTarget, deploymentDeadline } from '../../src/access/registry.js';
import { createInferenceAdmin } from '../../src/inference/admin.js';
import { verifyLiveStartup } from '../../src/inference/ledger.js';
import { uuid } from '../../src/inference/policy.js';
import { existsSync, statSync } from 'node:fs';

async function main() {
  const env = process.env;
  const target = databaseTarget(env['HOSTED_CONTROL_ADMIN_URL']);
  const owner = env['HOSTED_OPERATOR'];
  if (
    env['FG_APPROVED_CONTROL_ADMIN'] !== 'yes' ||
    !owner ||
    target.host !== '172.30.74.2:5432' ||
    !/^\/fg_[a-z0-9_]+_control$/.test(target.pathname) ||
    target.pathname.slice(1) !== env['FG_EXPECTED_CONTROL_DB']
  )
    throw new Error('Approved host control configuration required');
  const root = '/var/lib/funding-guard-witness/state';
  const deadline = deploymentDeadline(env['HOSTED_DEADLINE']);
  const pool = controlPool(target.href);
  try {
    const [operation, slot, date, reason, ...extra] = process.argv.slice(2);
    const invitations = createInviteAdmin(pool, deadline);
    const inference = createInferenceAdmin(pool, root);
    if (
      (operation === 'initialize-live-risk' ||
        operation === 'continue-live-risk' ||
        operation === 'open-live-window') &&
      !slot
    ) {
      const approval = await readApprovedRisk('/etc/funding-guard/live-risk-approval.json');
      if (
        approval.data.accountId !== env['FG_ACCOUNT_ID'] ||
        Date.parse(approval.data.expiresAt) > deadline.getTime()
      )
        throw new Error('The approved risk window must match the host account and access window');
      if (operation === 'initialize-live-risk') await inference.initializeRisk(approval);
      else {
        const witness = statSync(root);
        if (
          process.getuid?.() !== 0 ||
          witness.uid !== 10002 ||
          witness.gid !== 10001 ||
          existsSync('/etc/funding-guard/live.enabled') ||
          existsSync('/run/funding-guard-live-credentials/session.json') ||
          existsSync('/run/funding-guard-broker/inference.sock')
        )
          throw new Error('Continuation requires the fenced host and its approved witness');
        if (operation === 'open-live-window') await inference.openOperatingWindow(approval);
        else await inference.continueRisk(approval);
      }
    } else if (operation === 'verify-live-window' && !slot) {
      const approval = await readApprovedRisk('/etc/funding-guard/live-risk-approval.json');
      const now = Date.now();
      if (
        !approval.data.window ||
        approval.data.accountId !== env['FG_ACCOUNT_ID'] ||
        now < Date.parse(approval.data.startsAt) ||
        now >= Date.parse(approval.data.expiresAt) ||
        Date.parse(approval.data.expiresAt) > deadline.getTime()
      )
        throw new Error('A current approved operating window is required');
      await verifyLiveStartup(pool, root, approval, true);
    } else if (
      operation === 'release-live-capacity' &&
      slot &&
      date &&
      reason &&
      extra.length === 1 &&
      Object.hasOwn(riskBuckets, date) &&
      /^[1-9][0-9]*$/.test(reason)
    ) {
      await inference.releaseRisk(slot, date as RiskBucket, Number(reason), extra[0]!);
    } else if (operation === 'list' && !slot)
      console.log(JSON.stringify(await invitations.list(), null, 2));
    else if (operation === 'inspect-inference' && !slot)
      console.log(JSON.stringify(await inference.inspect(), null, 2));
    else if (operation === 'restore-quarantine' && !slot)
      await inference.suspend('RESTORE_QUARANTINE');
    else if (operation === 'suspend-inference' && !slot)
      await inference.suspend('OPERATOR_SUSPENSION');
    else if (operation === 'verify-suspended' && !slot) await inference.verifySuspended();
    else if (operation === 'quarantine-fenced-host' && slot && date?.startsWith('host:') && !reason)
      await inference.recoverDead(uuid.parse(slot), date);
    else if (
      (operation === 'issue' || operation === 'replace') &&
      slot &&
      slotPattern.test(slot) &&
      date &&
      reason &&
      !extra.length &&
      process.stdout.isTTY
    ) {
      const result = await invitations.change({
        operation: operation === 'issue' ? 'ISSUE' : 'REPLACE',
        slot,
        expires: deploymentDeadline(date),
        operator: owner,
        reason,
      });
      process.stdout.write(`Private invitation (shown once): ${result!.code}\n`);
    } else if (operation === 'revoke' && slot && date && !reason)
      await invitations.change({ operation: 'REVOKE', slot, operator: owner, reason: date });
    else throw new Error('Unsupported host control command');
  } finally {
    await pool.end();
  }
}
void main().catch(() => {
  console.error('Host control command refused. Verify the approved target and operator arguments.');
  process.exitCode = 1;
});
