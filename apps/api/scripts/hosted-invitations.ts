import { createInviteAdmin } from '../src/access/admin.js';
import { controlPool } from '../src/access/control.js';
import { databaseTarget, deploymentDeadline } from '../src/access/registry.js';

async function main() {
  const [verb, slot, date, reason, extra] = process.argv.slice(2);
  const operator = process.env['HOSTED_OPERATOR'];
  const control = databaseTarget(process.env['HOSTED_CONTROL_ADMIN_URL']);
  if (
    !(
      ['127.0.0.1', 'localhost', '[::1]'].includes(control.hostname) ||
      (process.env['FG_REHEARSAL_NETWORK'] === '1' && control.hostname === 'db')
    ) ||
    !/^\/fg72b_[a-f0-9]{16}_control$/.test(control.pathname)
  )
    throw new Error('The operator CLI accepts only a disposable local control database');
  const deadline = deploymentDeadline(process.env['HOSTED_DEADLINE']);
  const pool = controlPool(control.href);
  try {
    const tool = createInviteAdmin(pool, deadline);
    if (verb === 'list' && !slot) {
      console.log(JSON.stringify(await tool.list(), null, 2));
      return;
    }
    if (
      extra ||
      !verb ||
      !slot ||
      !operator ||
      !['issue', 'replace', 'revoke'].includes(verb) ||
      (verb === 'revoke' ? !date || !!reason : !date || !reason)
    )
      throw new Error('Invalid CLI arguments');
    if (verb !== 'revoke' && !process.stdout.isTTY)
      throw new Error('Invitation codes require a private interactive terminal');
    const result = await tool.change({
      operation: verb === 'issue' ? 'ISSUE' : verb === 'replace' ? 'REPLACE' : 'REVOKE',
      slot,
      operator,
      reason: (verb === 'revoke' ? date : reason)!,
      ...(verb === 'revoke' ? {} : { expires: deploymentDeadline(date) }),
    });
    if (result)
      console.log(
        `Invitation ${result.id}, expires ${result.expires!.toISOString()}\nPrivate code (shown once): ${result.code}`,
      );
    else console.log('Revoked');
  } finally {
    await pool.end();
  }
}
void main().catch(() => {
  console.error(
    'Invitation operation refused. Check the local target, arguments, grant status and terminal.',
  );
  process.exitCode = 1;
});
