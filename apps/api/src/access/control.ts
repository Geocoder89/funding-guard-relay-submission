import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import pg from 'pg';
import type { Pool, PoolClient } from 'pg';

export const sessionCookie = '__Host-fg_session';
export const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
export const newToken = () => randomBytes(32).toString('base64url');
export const digest = (value: string) => createHash('sha256').update(value).digest();
export const proof = (purpose: string, token: string) =>
  digest(`funding-guard:${purpose}:${token}`).toString('base64url');

export function matches(value: string | undefined, expected: string) {
  return (
    value !== undefined &&
    tokenPattern.test(value) &&
    timingSafeEqual(Buffer.from(value), Buffer.from(expected))
  );
}

export function controlPool(url: string) {
  const pool = new pg.Pool({
    connectionString: url,
    max: 3,
    connectionTimeoutMillis: 3000,
    idleTimeoutMillis: 10000,
    statement_timeout: 5000,
    application_name: 'funding-guard-control',
  });
  pool.on('error', () => {
    /* Idle failures are handled by the next bounded authentication query. */
  });
  return pool;
}

export async function transaction<T>(pool: Pool, work: (client: PoolClient) => Promise<T>) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const value = await work(client);
    await client.query('COMMIT');
    return value;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

// Both invitation administration and redemption serialize on the stable grant.
export async function lockGrant(client: PoolClient, id: string) {
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended('fg_grant:' || $1, 0))", [id]);
}

export interface WorkspaceIdentity {
  id: string;
  database_key: string;
  generation: number;
}
interface SessionRow extends WorkspaceIdentity {
  grant_id: string;
  expires_at: Date;
}
export function publicSession(row: SessionRow, token: string) {
  return {
    context: proof('session-context', token),
    csrf: proof('csrf', token),
    journal: proof('journal', JSON.stringify([row.grant_id, row.id, row.generation])),
  };
}

export type ExternalSessionIdleHours = 4 | 168;

export function createControl(
  pool: Pool,
  deadline: Date,
  externalIdleHours: ExternalSessionIdleHours = 4,
) {
  if (externalIdleHours !== 4 && externalIdleHours !== 168)
    throw new Error('An explicitly supported external session inactivity limit is required');
  return {
    async registry() {
      const { rows } = await pool.query<WorkspaceIdentity>(
        `SELECT id, database_key, generation FROM fg_workspace WHERE active ORDER BY id`,
      );
      await pool.query(`SELECT g.generation, i.consumed_at, s.idle_until FROM fg_grant g
        LEFT JOIN fg_invitation i ON i.grant_id = g.id LEFT JOIN fg_session s ON s.grant_id = g.id LIMIT 0`);
      return rows;
    },
    async redeem(
      code: string,
      previous?: string,
      verifyWorkspace?: (workspace: WorkspaceIdentity) => void,
    ) {
      if (!tokenPattern.test(code)) return null;
      const inviteDigest = digest(code);
      return transaction(pool, async (client) => {
        const candidate = (
          await client.query<{ grant_id: string }>(
            'SELECT grant_id FROM fg_invitation WHERE digest = $1',
            [inviteDigest],
          )
        ).rows[0];
        if (!candidate) return null;
        await lockGrant(client, candidate.grant_id);
        const row = (
          await client.query<SessionRow & { grant_generation: number; idle_hours: number }>(
            `SELECT w.id, w.database_key, w.generation, g.id AS grant_id,
                  g.generation AS grant_generation,
                  CASE WHEN g.access_group IN ('FRIEND','RELAY') THEN $3::int ELSE 4 END AS idle_hours,
                  LEAST(g.expires_at, $2::timestamptz, clock_timestamp() + interval '7 days') AS expires_at
           FROM fg_invitation i JOIN fg_grant g ON g.id = i.grant_id
           JOIN fg_workspace w ON w.id = g.workspace_id
           WHERE i.digest = $1 AND i.consumed_at IS NULL AND i.revoked_at IS NULL
             AND i.expires_at > clock_timestamp() AND i.grant_generation = g.generation
             AND g.revoked_at IS NULL AND w.active
             AND LEAST(g.expires_at, $2::timestamptz) > clock_timestamp()`,
            [inviteDigest, deadline, externalIdleHours],
          )
        ).rows[0];
        if (!row) return null;
        verifyWorkspace?.(row);
        const token = newToken();
        await client.query(
          'UPDATE fg_invitation SET consumed_at = clock_timestamp() WHERE digest = $1',
          [inviteDigest],
        );
        await client.query('DELETE FROM fg_session WHERE grant_id = $1 OR digest = $2', [
          row.grant_id,
          previous ? digest(previous) : null,
        ]);
        await client.query(
          `INSERT INTO fg_session
          (digest, grant_id, grant_generation, workspace_generation, expires_at, idle_until)
          VALUES ($1, $2, $3, $4, $5, LEAST($5, clock_timestamp() + $6::int * interval '1 hour'))`,
          [
            digest(token),
            row.grant_id,
            row.grant_generation,
            row.generation,
            row.expires_at,
            row.idle_hours,
          ],
        );
        return { token, expires: row.expires_at, session: publicSession(row, token) };
      });
    },
    async authenticate(token: string, touch = false) {
      const from = `FROM fg_grant g JOIN fg_workspace w ON w.id = g.workspace_id`;
      const where = `s.digest = $1 AND s.grant_id = g.id AND w.active AND g.revoked_at IS NULL
           AND s.grant_generation = g.generation AND s.workspace_generation = w.generation
           AND LEAST(s.expires_at, s.idle_until, g.expires_at, $2::timestamptz) > clock_timestamp()`;
      const fields = 'w.id, w.database_key, w.generation, g.id AS grant_id, s.expires_at';
      const { rows } = await pool.query<SessionRow>(
        touch
          ? `UPDATE fg_session s SET idle_until =
              LEAST(s.expires_at, g.expires_at, $2::timestamptz, clock_timestamp() +
                (CASE WHEN g.access_group IN ('FRIEND','RELAY') THEN $3::int ELSE 4 END) * interval '1 hour')
            ${from} WHERE ${where} RETURNING ${fields}`
          : `SELECT ${fields} ${from} JOIN fg_session s ON s.grant_id = g.id WHERE ${where}`,
        touch ? [digest(token), deadline, externalIdleHours] : [digest(token), deadline],
      );
      return rows[0] ?? null;
    },
    async logout(token: string) {
      await pool.query('DELETE FROM fg_session WHERE digest = $1', [digest(token)]);
    },
  };
}
export type Control = ReturnType<typeof createControl>;
