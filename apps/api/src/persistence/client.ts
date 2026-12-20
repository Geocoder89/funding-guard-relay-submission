import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.js';

/** Explicit connection configuration; never logs credentials or raw query arguments. */
export function createDatabaseClient(
  connectionString: string,
  schema = 'public',
  applicationName = 'funding-guard',
  hosted = false,
) {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(schema)) throw new Error('Invalid database schema');
  return new PrismaClient({
    adapter: new PrismaPg(
      {
        connectionString,
        max: hosted ? 2 : 4,
        ...(hosted
          ? { connectionTimeoutMillis: 3000, idleTimeoutMillis: 10000, statement_timeout: 15000 }
          : {}),
        application_name: applicationName,
        options: `-c search_path=${schema}`,
      },
      { schema },
    ),
  });
}
