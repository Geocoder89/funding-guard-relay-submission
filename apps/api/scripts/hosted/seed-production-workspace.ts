import { createDatabaseClient } from '../../src/persistence/client.js';
import { databaseTarget } from '../../src/access/registry.js';
import { seedSyntheticDatabase } from '../../src/persistence/seed.js';

async function main() {
  const env = process.env;
  const target = databaseTarget(env['DATABASE_URL']);
  if (
    env['FG_INITIAL_SYNTHETIC_SEED'] !== 'approved-new-workspace' ||
    target.host !== '172.30.74.2:5432' ||
    !/^\/fg_[a-z0-9_]+_workspace$/.test(target.pathname) ||
    target.pathname.slice(1) !== env['FG_EXPECTED_WORKSPACE_DB'] ||
    !env['FG_EXPECTED_WORKSPACE_ID'] ||
    !env['FG_EXPECTED_WORKSPACE_GENERATION']
  )
    throw new Error('Explicit new synthetic workspace required');
  const db = createDatabaseClient(target.href);
  try {
    const rows = await db.$queryRaw<{ workspace_id: string; generation: number }[]>`
      SELECT workspace_id,generation FROM fg_workspace_binding.identity
    `;
    if (
      rows.length !== 1 ||
      rows[0]?.workspace_id !== env['FG_EXPECTED_WORKSPACE_ID'] ||
      String(rows[0].generation) !== env['FG_EXPECTED_WORKSPACE_GENERATION']
    )
      throw new Error('Workspace binding mismatch');
    process.stdout.write((await seedSyntheticDatabase(db)) + '\n');
  } finally {
    await db.$disconnect();
  }
}
void main().catch(() => {
  console.error(
    'Production synthetic seed refused. Inspect the target binding and existing data using owner access.',
  );
  process.exitCode = 1;
});
