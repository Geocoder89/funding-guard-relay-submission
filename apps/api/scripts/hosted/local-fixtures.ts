import { randomBytes, randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import pg from 'pg';
import type { Pool } from 'pg';
import { createDatabaseClient } from '../../src/persistence/client.js';
import { seedSyntheticDatabase } from '../../src/persistence/seed.js';
import { slotPattern } from '../../src/access/admin.js';
import { transaction } from '../../src/access/control.js';
import { databaseTarget } from '../../src/access/registry.js';

const sqlIdentifier = (value: string) => {
  if (!/^[a-z][a-z0-9_]{0,62}$/.test(value)) throw new Error('Invalid fixture identifier');
  return `"${value}"`;
};
function adminTarget(value: string) {
  const url = databaseTarget(value);
  if (
    !(
      ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
      (process.env['FG_REHEARSAL_NETWORK'] === '1' && url.hostname === 'db')
    ) ||
    !/^\/funding_guard(?:_m3a)?_test$/.test(url.pathname)
  )
    throw new Error('An isolated loopback synthetic cluster is required');
  return url;
}
const fixturePool = (url: URL) =>
  new pg.Pool({ connectionString: url.href, max: 1, connectionTimeoutMillis: 3000 });

async function applyControlMigrations(pool: Pool) {
  await pool.query(
    'CREATE TABLE fg_control_migration (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())',
  );
  const root = new URL('../../prisma/control/migrations/', import.meta.url);
  for (const entry of (await readdir(root, { withFileTypes: true }))
    .filter((e) => e.isDirectory())
    .sort((a, b) => a.name.localeCompare(b.name))) {
    const body = await readFile(new URL(`${entry.name}/migration.sql`, root), 'utf8');
    const connection = await pool.connect();
    try {
      await connection.query('BEGIN');
      await connection.query(body);
      await connection.query('INSERT INTO fg_control_migration(version) VALUES($1)', [entry.name]);
      await connection.query('COMMIT');
    } catch (error) {
      await connection.query('ROLLBACK');
      throw error;
    } finally {
      connection.release();
    }
  }
}

export async function createLocalHostedFixtures(
  adminUrl: string,
  deadline: Date,
  slots: readonly string[],
  capacity: number,
) {
  if (
    !Number.isSafeInteger(capacity) ||
    capacity < 1 ||
    !slots.length ||
    slots.length > capacity ||
    new Set(slots).size !== slots.length ||
    slots.some((slot) => !slotPattern.test(slot))
  )
    throw new Error('Choose distinct approved workspace slots within capacity');
  const target = adminTarget(adminUrl);
  const prefix = `fg72b_${randomBytes(8).toString('hex')}`;
  const admin = fixturePool(target);
  const databases: string[] = [];
  const roles: string[] = [];
  async function createTarget(suffix: string) {
    const db = `${prefix}_${suffix}`;
    const role = `${db}_runtime`;
    const password = randomBytes(24).toString('hex');
    const adminDb = new URL(target);
    adminDb.pathname = `/${db}`;
    const runtime = new URL(adminDb);
    runtime.username = role;
    runtime.password = password;
    await admin.query(
      `CREATE ROLE ${sqlIdentifier(role)} LOGIN PASSWORD '${password}' CONNECTION LIMIT 3`,
    );
    roles.push(role);
    await admin.query(`CREATE DATABASE ${sqlIdentifier(db)} TEMPLATE template0`);
    databases.push(db);
    await admin.query(`REVOKE ALL ON DATABASE ${sqlIdentifier(db)} FROM PUBLIC`);
    await admin.query(`GRANT CONNECT ON DATABASE ${sqlIdentifier(db)} TO ${sqlIdentifier(role)}`);
    return { adminDb, runtime, role: sqlIdentifier(role) };
  }
  const close = async () => {
    try {
      for (const db of databases.reverse())
        await admin.query(`DROP DATABASE ${sqlIdentifier(db)} WITH (FORCE)`);
      for (const role of roles.reverse()) await admin.query(`DROP ROLE ${sqlIdentifier(role)}`);
    } finally {
      await admin.end();
    }
  };
  try {
    const control = await createTarget('control');
    const operator = fixturePool(control.adminDb);
    const credentials = new Map<string, URL>();
    try {
      await applyControlMigrations(operator);
      const brokerRole = `${prefix}_broker_runtime`;
      const brokerPassword = randomBytes(24).toString('hex');
      const broker = new URL(control.adminDb);
      broker.username = brokerRole;
      broker.password = brokerPassword;
      await admin.query(
        `CREATE ROLE ${sqlIdentifier(brokerRole)} LOGIN PASSWORD '${brokerPassword}' CONNECTION LIMIT 3`,
      );
      roles.push(brokerRole);
      const role = sqlIdentifier(brokerRole);
      await operator.query(`
        GRANT CONNECT ON DATABASE ${sqlIdentifier(control.adminDb.pathname.slice(1))} TO ${role};
        GRANT USAGE ON SCHEMA public, fg_inference TO ${role};
        GRANT SELECT ON fg_workspace, fg_grant, fg_session TO ${role};
        GRANT SELECT ON fg_inference.deployment, fg_inference.allowance, fg_inference.attempt TO ${role};
        GRANT UPDATE (suspended) ON fg_inference.deployment TO ${role};
        GRANT INSERT ON fg_inference.attempt, fg_inference.event, fg_inference.usage_observation TO ${role};
        GRANT USAGE ON SEQUENCE fg_inference.event_id_seq TO ${role};
        GRANT UPDATE (state,claimed_at,worker_pid,worker_host,finished_at,input_tokens,output_tokens,actual_cost)
          ON fg_inference.attempt TO ${role};`);

      await operator.query(`REVOKE CREATE ON SCHEMA public FROM PUBLIC;
        GRANT USAGE ON SCHEMA public TO ${control.role};
        GRANT SELECT ON fg_workspace, fg_grant, fg_invitation, fg_session, fg_control_migration TO ${control.role};
        GRANT UPDATE (consumed_at) ON fg_invitation TO ${control.role};
        GRANT INSERT, DELETE ON fg_session TO ${control.role};
        GRANT UPDATE (idle_until) ON fg_session TO ${control.role};`);
      const migration = await readFile(
        new URL('../../prisma/migrations/202611270001_m3a/migration.sql', import.meta.url),
        'utf8',
      );
      const identityMigration = await readFile(
        new URL(
          '../../prisma/workspace/migrations/202612070001_workspace_identity/migration.sql',
          import.meta.url,
        ),
        'utf8',
      );
      async function add(slot: string, db: Pool) {
        if (
          !slotPattern.test(slot) ||
          credentials.size >= capacity ||
          credentials.has(slot.replace('-', '_'))
        )
          throw new Error(
            'Workspace slot is invalid, already provisioned or capacity is exhausted',
          );
        const key = slot.replace('-', '_');
        const id = randomUUID();
        const generation = 1;
        const data = await createTarget(key);
        const setup = fixturePool(data.adminDb);
        try {
          await setup.query(migration);
          await transaction(setup, async (connection) => {
            await connection.query(identityMigration);
            await connection.query(
              'INSERT INTO fg_workspace_binding.identity(workspace_id, generation) VALUES ($1, $2)',
              [id, generation],
            );
            await connection.query(`GRANT USAGE ON SCHEMA fg_workspace_binding TO ${data.role};
              GRANT SELECT ON fg_workspace_binding.identity TO ${data.role};`);
          });
          await setup.query(`REVOKE CREATE ON SCHEMA public FROM PUBLIC;
            GRANT USAGE ON SCHEMA public TO ${data.role};
            GRANT SELECT ON ALL TABLES IN SCHEMA public TO ${data.role};
            GRANT INSERT ON "DecisionEvaluation", "DecisionSelection", "Evidence", "ObligationRevision" TO ${data.role};
            GRANT UPDATE ("snapshotVersion") ON "Business" TO ${data.role};
            GRANT UPDATE ("currentRevisionId") ON "Obligation" TO ${data.role};
            GRANT UPDATE ("status", "humanCorrections", "reviewReason", "reviewedAt", "comparedRevisionId", "matchedObligationId") ON "Evidence" TO ${data.role};`);
        } finally {
          await setup.end();
        }
        const seeder = createDatabaseClient(data.adminDb.href);
        try {
          await seedSyntheticDatabase(seeder);
        } finally {
          await seeder.$disconnect();
        }
        await transaction(db, async (connection) => {
          await connection.query(
            'INSERT INTO fg_workspace(id,database_key,generation) VALUES ($1,$2,$3)',
            [id, key, generation],
          );
          await connection.query(
            `INSERT INTO fg_grant(id,slot,workspace_id,access_group,expires_at)
          VALUES($1,$2,$3,$4,$5)`,
            [
              randomUUID(),
              slot,
              id,
              slot === 'owner' ? 'OWNER' : slot.startsWith('friend') ? 'FRIEND' : 'RELAY',
              deadline,
            ],
          );
        });
        credentials.set(key, data.runtime);
      }
      for (const slot of slots) await add(slot, operator);
      return {
        prefix,
        control,
        broker,
        credentials,
        close,
        detach: () => admin.end(),
        async add(slot: string) {
          const db = fixturePool(control.adminDb);
          try {
            await add(slot, db);
          } finally {
            await db.end();
          }
        },
      };
    } finally {
      await operator.end();
    }
  } catch (error) {
    await close();
    throw error;
  }
}
