import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { digest, lockGrant, newToken, transaction } from './control.js';

export const slotPattern = /^(owner|(friend|relay)-[1-9][0-9]{0,8})$/;

export function createInviteAdmin(pool: Pool, deadline: Date) {
  return {
    async list() {
      return (
        await pool.query(`SELECT g.slot, g.access_group, g.expires_at AS grant_expires_at,
        g.revoked_at AS grant_revoked_at, w.generation AS workspace_generation,
        i.id AS invitation_id, i.expires_at, i.consumed_at, i.revoked_at, i.created_at
        FROM fg_grant g JOIN fg_workspace w ON w.id = g.workspace_id
        LEFT JOIN LATERAL (SELECT id, expires_at, consumed_at, revoked_at, created_at
          FROM fg_invitation WHERE grant_id = g.id ORDER BY created_at DESC, id DESC LIMIT 1) i ON true
        ORDER BY g.slot`)
      ).rows;
    },
    async change(input: {
      operation: 'ISSUE' | 'REPLACE' | 'REVOKE';
      slot: string;
      operator: string;
      reason: string;
      expires?: Date;
    }) {
      if (
        !slotPattern.test(input.slot) ||
        !input.operator.trim() ||
        input.operator.length > 100 ||
        !input.reason.trim() ||
        input.reason.length > 300
      )
        throw new Error('Invalid operator request');
      if (input.operation !== 'REVOKE' && !Number.isFinite(input.expires?.getTime()))
        throw new Error('An explicit invitation expiry is required');
      return transaction(pool, async (client) => {
        const target = (
          await client.query<{ id: string }>('SELECT id FROM fg_grant WHERE slot = $1', [
            input.slot,
          ])
        ).rows[0];
        if (!target) throw new Error('Unknown grant');
        await lockGrant(client, target.id);
        const grant = (
          await client.query<{ expires_at: Date; revoked_at: Date | null; now: Date }>(
            'SELECT expires_at, revoked_at, clock_timestamp() AS now FROM fg_grant WHERE id = $1',
            [target.id],
          )
        ).rows[0]!;
        const expires =
          input.expires &&
          new Date(
            Math.min(input.expires.getTime(), grant.expires_at.getTime(), deadline.getTime()),
          );
        if (input.operation !== 'REVOKE' && (!expires || expires <= grant.now))
          throw new Error('The grant or requested invitation has expired');
        if (input.operation === 'ISSUE') {
          const existing = await client.query(
            'SELECT id FROM fg_invitation WHERE grant_id = $1 LIMIT 1',
            [target.id],
          );
          if (grant.revoked_at || existing.rowCount)
            throw new Error('Use replacement for an existing grant');
        } else {
          await client.query(
            `UPDATE fg_grant SET generation = generation + 1,
            revoked_at = CASE WHEN $2 = 'REVOKE' THEN clock_timestamp() ELSE NULL END WHERE id = $1`,
            [target.id, input.operation],
          );
          await client.query(
            'UPDATE fg_invitation SET revoked_at = clock_timestamp() WHERE grant_id = $1 AND revoked_at IS NULL',
            [target.id],
          );
          await client.query('DELETE FROM fg_session WHERE grant_id = $1', [target.id]);
        }
        const issued =
          input.operation === 'REVOKE' ? null : { id: randomUUID(), code: newToken(), expires };
        if (issued)
          await client.query(
            `INSERT INTO fg_invitation(id,grant_id,grant_generation,digest,expires_at)
          SELECT $1,id,generation,$2,$3 FROM fg_grant WHERE id = $4`,
            [issued.id, digest(issued.code), expires, target.id],
          );
        await client.query(
          `INSERT INTO fg_access_audit(id, grant_id, operation, operator, reason, invitation_id)
          VALUES ($1,$2,$3,$4,$5,$6)`,
          [
            randomUUID(),
            target.id,
            input.operation,
            input.operator,
            input.reason,
            issued?.id ?? null,
          ],
        );
        return issued;
      });
    },
  };
}
