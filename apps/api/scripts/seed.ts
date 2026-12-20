import { createDatabaseClient } from '../src/persistence/client.js';
import { seedSyntheticDatabase } from '../src/persistence/seed.js';

const url = process.env['DATABASE_URL'];
if (!url) throw new Error('DATABASE_URL is required');
const target = new URL(url);
if (
  !['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname) ||
  !['/funding_guard', '/funding_guard_m3a_test'].includes(target.pathname)
)
  throw new Error('Seed requires an explicitly supported local synthetic database');
const client = createDatabaseClient(url, target.searchParams.get('schema') ?? 'public');
try {
  console.log(await seedSyntheticDatabase(client));
} finally {
  await client.$disconnect();
}
