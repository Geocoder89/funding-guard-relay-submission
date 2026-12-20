import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { createDatabaseClient } from '../src/persistence/client.js';

export function databaseTestUrl(): string {
  const value = process.env['DATABASE_TEST_URL'];
  if (!value) throw new Error('DATABASE_TEST_URL is required; database tests never silently skip');
  const url = new URL(value);
  if (
    !(
      ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
      (process.env['FG_REHEARSAL_NETWORK'] === '1' && url.hostname === 'db')
    ) ||
    !/^\/funding_guard(?:_m3a)?_test$/.test(url.pathname)
  )
    throw new Error('Database tests require an explicitly named local synthetic test database');
  return value;
}

export async function createTestDatabaseSchema(viaPrisma = false) {
  const url = databaseTestUrl();
  const schema = `pfg_test_${randomUUID().replaceAll('-', '')}`;
  const admin = new pg.Pool({ connectionString: url });
  await admin.query(`CREATE SCHEMA "${schema}"`);
  const sql = new pg.Pool({
    connectionString: url,
    options: `-c search_path=${schema} -c timezone=Pacific/Auckland`,
    max: 4,
  });
  const client = createDatabaseClient(url, schema, schema);
  const cleanup = async () => {
    await client.$disconnect();
    await sql.end();
    // Only this invocation's randomly named schema; never reset an existing target.
    await admin.query(`DROP SCHEMA "${schema}" CASCADE`);
    await admin.end();
  };
  try {
    if (viaPrisma) {
      const target = new URL(url);
      target.searchParams.set('schema', schema);
      await promisify(execFile)(
        process.execPath,
        [
          fileURLToPath(new URL('../../../node_modules/prisma/build/index.js', import.meta.url)),
          'migrate',
          'deploy',
          '--config',
          fileURLToPath(new URL('../prisma.config.ts', import.meta.url)),
        ],
        { env: { ...process.env, DATABASE_URL: target.href }, timeout: 30_000 },
      );
    } else {
      const migration = await readFile(
        new URL('../prisma/migrations/202611270001_m3a/migration.sql', import.meta.url),
        'utf8',
      );
      await sql.query(migration);
    }
    return { schema, sql, client, cleanup };
  } catch (error) {
    await cleanup();
    throw error;
  }
}
