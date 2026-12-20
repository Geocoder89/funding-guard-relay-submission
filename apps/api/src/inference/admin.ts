import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { lockGrant, transaction } from '../access/control.js';
import { audit, deployment, verifyOperatingHistory } from './ledger.js';
import type { Attempt, Deployment } from './ledger.js';
import { canonicalNarrativeJson as canonical } from '../application/narrative.js';
import { policy, reservation } from './policy.js';
import {
  durableMarker,
  initializeContinuationWitness,
  initializeOperatingWitness,
  initializeWitness,
  readWitness,
  requireNoContinuation,
  observedUsage,
  witnessDirectory,
} from './witness.js';
import { hostname } from 'node:os';

import {
  riskPolicy,
  riskReservation,
  riskDispatches,
  riskCeiling,
  verificationDispatches,
  riskBuckets,
  windowAllocation,
  windowGrantGroup,
} from './risk.js';
import type { RiskApproval, RiskBucket } from './risk.js';

const buckets = { OWNER: 20, FRIEND: 30, FRIEND_EXPANSION: 30, RELAY: 60, CONTINGENCY: 10 };
const baseAllowance = { OWNER: 20, FRIEND: 10, RELAY: 15 };
type Group = keyof typeof baseAllowance;
const lookup = async (client: PoolClient, slot: string) => {
  const grant = (
    await client.query<{ id: string; access_group: Group }>(
      'SELECT id,access_group FROM public.fg_grant WHERE slot = $1',
      [slot],
    )
  ).rows[0];
  if (!grant) throw new Error('Unknown provisioned slot');
  return grant;
};

export function createInferenceAdmin(pool: Pool, witness: string) {
  return {
    async initialize(starts: Date, ends: Date) {
      if (!Number.isFinite(starts.getTime()) || !(starts < ends))
        throw new Error('Invalid deployment window');
      const id = randomUUID();
      await transaction(pool, async (client) => {
        requireNoContinuation(witness);
        await client.query(
          `INSERT INTO fg_inference.deployment
          (id,starts_at,ends_at,dispatch_ceiling,monetary_ceiling,reservation,policy)
          VALUES ($1,$2,$3,150,3000000,$4,$5)`,
          [id, starts, ends, reservation.toString(), policy],
        );
        for (const [name, capacity] of Object.entries(buckets))
          await client.query('INSERT INTO fg_inference.bucket(name,capacity) VALUES ($1,$2)', [
            name,
            capacity,
          ]);
        initializeWitness(witness, id);
        await audit(client, 'INITIALIZED', null, { deployment: id });
      });
      return id;
    },
    async initializeRisk(approval: RiskApproval) {
      const data = approval.data;
      if (data.continuationOf) throw new Error('A separate continuation operation is required');
      await transaction(pool, async (client) => {
        requireNoContinuation(witness);
        const owner = await lookup(client, 'owner');
        const grant = (
          await client.query<{ eligible: boolean }>(
            `
          SELECT revoked_at IS NULL AND expires_at > clock_timestamp() AND expires_at >= $2 AS eligible
          FROM public.fg_grant WHERE id = $1`,
            [owner.id, data.expiresAt],
          )
        ).rows[0];
        if (
          owner.access_group !== 'OWNER' ||
          !grant?.eligible ||
          Date.now() >= Date.parse(data.expiresAt)
        )
          throw new Error('A current owner grant covering the approval window is required');
        await client.query(
          `INSERT INTO fg_inference.deployment
          (id,starts_at,ends_at,dispatch_ceiling,monetary_ceiling,reservation,policy,approval_digest,eligible_dispatches)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
          [
            data.deploymentId,
            data.startsAt,
            data.expiresAt,
            riskDispatches,
            riskCeiling.toString(),
            riskReservation.toString(),
            riskPolicy,
            approval.digest,
            verificationDispatches,
          ],
        );
        for (const [name, capacity] of Object.entries(riskBuckets))
          await client.query('INSERT INTO fg_inference.bucket(name,capacity) VALUES ($1,$2)', [
            name,
            capacity,
          ]);
        await client.query(
          'INSERT INTO fg_inference.allowance(grant_id,dispatches) VALUES ($1,$2)',
          [owner.id, verificationDispatches],
        );
        initializeWitness(witness, data.deploymentId);
        await audit(client, 'INITIAL_VERIFICATION_APPROVED', null, {
          policy: riskPolicy,
          eligible: verificationDispatches,
        });
      });
    },
    async continueRisk(approval: RiskApproval) {
      const data = approval.data;
      if (data.window) throw new Error('Use the operating window operation');
      if (!data.continuationOf) throw new Error('Explicit predecessor approval is required');
      await transaction(pool, async (client) => {
        const previous = await deployment(client);
        if (
          previous.id !== data.continuationOf ||
          previous.predecessor_id !== null ||
          previous.policy !== riskPolicy ||
          !previous.suspended ||
          previous.eligible_dispatches !== verificationDispatches ||
          data.deploymentId === previous.id
        )
          throw new Error('An unused suspended original deployment is required');
        const status = (
          await client.query<{ unused: boolean; audited: boolean }>(
            `SELECT NOT EXISTS (SELECT FROM fg_inference.attempt)
                    AND NOT EXISTS (SELECT FROM fg_inference.usage_observation) AS unused,
                  EXISTS (SELECT FROM fg_inference.event WHERE kind='OPERATOR_SUSPENSION'
                            AND details->>'witness'='RECORDED') AS audited`,
          )
        ).rows[0]!;
        if (!status.unused || !status.audited)
          throw new Error('Predecessor accounting or suspension is unresolved');
        const owner = await lookup(client, 'owner');
        await lockGrant(client, owner.id);
        const grant = (
          await client.query<{ current: boolean; fixed_allowance: boolean }>(
            `SELECT g.access_group='OWNER' AND g.revoked_at IS NULL AND w.active
                  AND g.expires_at >= $2 AND g.expires_at > clock_timestamp()
                  AND $2::timestamptz > clock_timestamp() AS current,
                  (SELECT COALESCE(sum(dispatches),0)=4 FROM fg_inference.allowance)
                  AND COALESCE((SELECT dispatches=4 FROM fg_inference.allowance
                    WHERE grant_id=g.id), false) AS fixed_allowance
           FROM public.fg_grant g JOIN public.fg_workspace w ON w.id=g.workspace_id WHERE g.id=$1`,
            [owner.id, data.expiresAt],
          )
        ).rows[0];
        const { rows: held } = await client.query<{ name: string; capacity: number }>(
          'SELECT name,capacity FROM fg_inference.bucket',
        );
        if (
          !grant?.current ||
          !grant.fixed_allowance ||
          held.length !== Object.keys(riskBuckets).length ||
          held.some(({ name, capacity }) => riskBuckets[name as RiskBucket] !== capacity)
        )
          throw new Error('The original owner allowance and held allocations are required');
        await client.query(
          `INSERT INTO fg_inference.deployment
          (singleton,id,predecessor_id,starts_at,ends_at,dispatch_ceiling,monetary_ceiling,
            reservation,policy,approval_digest,eligible_dispatches)
          VALUES (false,$1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
          [
            data.deploymentId,
            previous.id,
            data.startsAt,
            data.expiresAt,
            riskDispatches,
            riskCeiling.toString(),
            riskReservation.toString(),
            riskPolicy,
            approval.digest,
            verificationDispatches,
          ],
        );
        initializeContinuationWitness(witness, {
          id: data.deploymentId,
          predecessor_id: previous.id,
          approval_digest: approval.digest,
        });
        await audit(client, 'ZERO_DISPATCH_CONTINUATION', null, {
          predecessor: previous.id,
          successor: data.deploymentId,
          eligible: verificationDispatches,
        });
      });
    },
    async openOperatingWindow(approval: RiskApproval) {
      const { data, digest } = approval;
      const window = data.window;
      if (!window || !data.continuationOf)
        throw new Error('Explicit operating window approval required');
      await transaction(pool, async (client) => {
        const prior = await deployment(client);
        if (
          prior.id !== data.continuationOf ||
          !prior.suspended ||
          prior.policy !== riskPolicy ||
          Date.parse(data.expiresAt) <= Date.now()
        )
          throw new Error('The current suspended predecessor is required');
        const attempts = await verifyOperatingHistory(client, witness, prior, true);
        if (attempts.some((attempt) => attempt.state === 'RESERVED' || attempt.state === 'SENDING'))
          throw new Error('Outstanding reservations must be reconciled');
        // Compare the independent provider-usage records with the durable database
        // before moving the ledger forward, including the conservatively debited attempt.
        const usage = (
          await client.query<{
            id: string;
            deployment_id: string;
            evidence: object;
          }>(
            'SELECT a.id,a.deployment_id,u.evidence FROM fg_inference.attempt a ' +
              'JOIN fg_inference.usage_observation u ON a.id=u.attempt_id',
          )
        ).rows;
        const finished = attempts.filter((a) => a.state === 'ACCOUNTED' || a.state === 'UNCERTAIN');
        const lineage = (await client.query<Deployment>('SELECT * FROM fg_inference.deployment'))
          .rows;
        if (
          usage.length !== finished.length ||
          usage.some(({ id, deployment_id, evidence }) => {
            const entry = lineage.find((row) => row.id === deployment_id);
            if (!entry) return true;
            const external = observedUsage(
              witnessDirectory(witness, entry, true, true),
              entry.id,
              id,
            );
            // Compare at SQL JSONB normalization, since the external JSON preserves wire ordering.
            return (
              !external ||
              !finished.some((a) => a.id === id) ||
              canonical(evidence) !== canonical(external)
            );
          })
        )
          throw new Error('Independent provider usage does not match the database ledger');
        const holds = (
          await client.query<{ name: string; capacity: number }>(
            'SELECT name,capacity FROM fg_inference.bucket',
          )
        ).rows;
        if (
          holds.length !== Object.keys(riskBuckets).length ||
          holds.some(({ name, capacity }) => riskBuckets[name as RiskBucket] !== capacity)
        )
          throw new Error('Original held allocations must be preserved');
        const owner = await lookup(client, 'owner');
        const fixed = (
          await client.query<{ intact: boolean }>(
            'SELECT COALESCE(sum(dispatches),0)=4 AND ' +
              'COALESCE(max(dispatches) FILTER (WHERE grant_id=$1)=4,false) AS intact FROM fg_inference.allowance',
            [owner.id],
          )
        ).rows[0];
        if (!fixed?.intact) throw new Error('Original owner allowance must be preserved');
        const available = (
          await client.query<{
            total: number;
            owner: number;
            friend: number;
            relay: number;
            money: string;
          }>(
            `SELECT count(*)::int AS total, count(*) FILTER (WHERE access_group='OWNER')::int AS owner,
             count(*) FILTER (WHERE access_group='FRIEND')::int AS friend,
             count(*) FILTER (WHERE access_group='RELAY')::int AS relay,
             COALESCE(sum(reserved),0)::text AS money FROM fg_inference.attempt WHERE state <> 'UNSENT'`,
          )
        ).rows[0]!;
        const allocation = windowAllocation(window);
        const calls = allocation.OWNER + allocation.FRIEND + allocation.RELAY;
        if (
          calls + available.total > riskDispatches ||
          BigInt(available.money) + BigInt(calls) * riskReservation > riskCeiling ||
          (window.kind === 'OWNER' &&
            (window.grants[0]?.id !== owner.id || calls + available.owner > 4)) ||
          (allocation.FRIEND > 0 && allocation.FRIEND + available.friend > riskBuckets.FRIEND) ||
          (allocation.RELAY > 0 && allocation.RELAY + available.relay > riskBuckets.RELAY)
        )
          throw new Error('The operating window exceeds its remaining aggregate allocation');
        if (window.kind !== 'OWNER') {
          const accepted = lineage.find(
            (row) =>
              row.id === window.acceptanceOf && row.operating_kind === 'OWNER' && row.suspended,
          );
          const completed = (
            await client.query<{ operation: string }>(
              `SELECT a.operation FROM fg_inference.attempt a JOIN fg_inference.deployment d ON d.id=a.deployment_id
             WHERE d.operating_kind='OWNER' AND d.operating_sequence <= $1
               AND a.state='ACCOUNTED' AND a.access_group='OWNER' ORDER BY a.claimed_at,a.id`,
              [accepted?.operating_sequence],
            )
          ).rows.map((row) => row.operation);
          if (!accepted || completed.join(',') !== 'EXTRACTION,NARRATIVE_V2,NARRATIVE_V2')
            throw new Error('A separately reviewed, complete owner acceptance is required');
        }
        for (const grant of [...window.grants].sort((a, b) => a.id.localeCompare(b.id))) {
          await lockGrant(client, grant.id);
          const eligible = (
            await client.query(
              `SELECT g.id FROM fg_grant g JOIN fg_workspace w ON w.id=g.workspace_id
             WHERE g.id=$1 AND g.access_group=$2 AND g.generation=$3 AND w.generation=$4
             AND g.revoked_at IS NULL AND w.active AND g.expires_at >= $5`,
              [
                grant.id,
                windowGrantGroup(window.kind, grant),
                grant.grantGeneration,
                grant.workspaceGeneration,
                data.expiresAt,
              ],
            )
          ).rowCount;
          if (!eligible) throw new Error('Named grant is not eligible for the full window');
        }
        const operating_sequence = (prior.operating_sequence ?? 0) + 1;
        await client.query(
          `INSERT INTO fg_inference.deployment
           (singleton,id,predecessor_id,starts_at,ends_at,dispatch_ceiling,monetary_ceiling,
            reservation,policy,approval_digest,eligible_dispatches,operating_sequence,operating_kind,operating_grants)
           VALUES (NULL,$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
          [
            data.deploymentId,
            prior.id,
            data.startsAt,
            data.expiresAt,
            riskDispatches,
            riskCeiling.toString(),
            riskReservation.toString(),
            riskPolicy,
            digest,
            calls,
            operating_sequence,
            window.kind,
            JSON.stringify(window.grants),
          ],
        );
        // The append-only witness is synced before the commit. Any partial commit
        // leaves a fence for manual reconciliation instead of reusable capacity.
        initializeOperatingWitness(witness, {
          id: data.deploymentId,
          predecessor_id: prior.id,
          approval_digest: digest,
          operating_sequence,
        });
        await audit(client, 'OPERATING_WINDOW_APPROVED', null, {
          from: prior.id,
          to: data.deploymentId,
          sequence: operating_sequence,
          calls,
          kind: window.kind,
          ...(window.kind === 'EXTERNAL' ? { allocation } : {}),
          approvalDigest: digest,
          ...(window.kind !== 'OWNER' ? { ownerAcceptance: window.acceptanceOf } : {}),
        });
      });
    },
    releaseRisk(slot: string, bucket: RiskBucket, amount: number, review: string) {
      if (
        !Object.hasOwn(riskBuckets, bucket) ||
        !Number.isInteger(amount) ||
        amount < 1 ||
        amount > riskDispatches ||
        !/^[A-Za-z0-9_-]{1,80}$/.test(review)
      )
        throw new Error('A reviewed capacity release is required');
      return transaction(pool, async (client) => {
        const row = await deployment(client);
        if (
          row.policy !== riskPolicy ||
          row.predecessor_id ||
          row.operating_sequence != null ||
          row.suspended ||
          Date.now() >= row.ends_at.getTime()
        )
          throw new Error('This policy cannot release capacity');
        const completed = await client.query(
          `SELECT id FROM fg_inference.attempt
          WHERE deployment_id=$1 AND state='ACCOUNTED' AND access_group='OWNER' LIMIT 4`,
          [row.id],
        );
        const pending = await client.query(
          `SELECT id FROM fg_inference.attempt
          WHERE deployment_id=$1 AND state IN ('RESERVED','SENDING') LIMIT 1`,
          [row.id],
        );
        if (completed.rowCount !== verificationDispatches || pending.rowCount)
          throw new Error('Verification accounting and fencing must be resolved first');
        const dest = await lookup(client, slot);
        if (
          bucket !== 'CONTINGENCY' &&
          (bucket === 'OWNER_LATER' ? 'OWNER' : bucket) !== dest.access_group
        )
          throw new Error('Protected group allocation');
        const changed = await client.query(
          'UPDATE fg_inference.bucket SET capacity=capacity-$2 WHERE name=$1 AND capacity >= $2',
          [bucket, amount],
        );
        if (!changed.rowCount) throw new Error('Insufficient held capacity');
        await client.query(
          `INSERT INTO fg_inference.allowance(grant_id,dispatches) VALUES ($1,$2)
          ON CONFLICT (grant_id) DO UPDATE SET dispatches=fg_inference.allowance.dispatches + EXCLUDED.dispatches`,
          [dest.id, amount],
        );
        await client.query(
          'UPDATE fg_inference.deployment SET eligible_dispatches=eligible_dispatches+$1 WHERE id=$2',
          [amount, row.id],
        );
        await audit(client, 'STAGED_CAPACITY_RELEASED', null, {
          grant: dest.id,
          bucket,
          amount,
          review,
        });
      });
    },
    allocate(slot: string, source: 'base' | 'expansion' | 'contingency', extra = 0) {
      return transaction(pool, async (client) => {
        if ((await deployment(client)).approval_digest)
          throw new Error('Use the staged risk release');
        const dest = await lookup(client, slot);
        if (
          !['base', 'expansion', 'contingency'].includes(source) ||
          (source === 'expansion' && dest.access_group !== 'FRIEND')
        )
          throw new Error('Invalid allocation source');
        const bucket =
          source === 'base'
            ? dest.access_group
            : source === 'expansion'
              ? 'FRIEND_EXPANSION'
              : 'CONTINGENCY';
        const amount = source === 'contingency' ? extra : baseAllowance[dest.access_group];
        if (!Number.isSafeInteger(amount) || amount < 1 || amount > 60)
          throw new Error('Invalid allowance');
        if (
          source !== 'contingency' &&
          (
            await client.query(
              'SELECT 1 FROM fg_inference.allowance WHERE grant_id = $1 AND dispatches > 0',
              [dest.id],
            )
          ).rowCount
        )
          throw new Error('Initial allowance already assigned');
        if (
          !(
            await client.query(
              'UPDATE fg_inference.bucket SET capacity = capacity - $2 WHERE name = $1 AND capacity >= $2',
              [bucket, amount],
            )
          ).rowCount
        )
          throw new Error('Insufficient unassigned capacity');
        await client.query(
          `INSERT INTO fg_inference.allowance(grant_id,dispatches) VALUES ($1,$2)
          ON CONFLICT (grant_id) DO UPDATE SET dispatches = fg_inference.allowance.dispatches + EXCLUDED.dispatches`,
          [dest.id, amount],
        );
        await audit(client, 'ALLOCATED', null, { grant: dest.id, bucket, amount });
      });
    },
    reassign(fromSlot: string, toSlot: string, amount: number) {
      if (!Number.isSafeInteger(amount) || amount < 1 || amount > 150)
        throw new Error('Invalid reassignment');
      return transaction(pool, async (client) => {
        if ((await deployment(client)).approval_digest)
          throw new Error('Use the staged risk release');
        const from = await lookup(client, fromSlot);
        const to = await lookup(client, toSlot);
        if (from.id === to.id || from.access_group !== to.access_group)
          throw new Error('Reassignment must remain within the same group');
        const change = await client.query(
          `UPDATE fg_inference.allowance SET dispatches = dispatches - $2
          WHERE grant_id = $1 AND dispatches >= $2 + (SELECT count(*) FROM fg_inference.attempt WHERE grant_id = $1 AND state <> 'UNSENT')`,
          [from.id, amount],
        );
        if (!change.rowCount) throw new Error('Insufficient unused allowance');
        await client.query(
          `INSERT INTO fg_inference.allowance(grant_id,dispatches) VALUES ($1,$2)
          ON CONFLICT (grant_id) DO UPDATE SET dispatches = fg_inference.allowance.dispatches + EXCLUDED.dispatches`,
          [to.id, amount],
        );
        await audit(client, 'REASSIGNED', null, { from: from.id, to: to.id, amount });
      });
    },
    cancel(id: string) {
      return transaction(pool, async (client) => {
        await deployment(client);
        const changed = await client.query(
          `UPDATE fg_inference.attempt SET state = 'UNSENT', finished_at = clock_timestamp()
          WHERE id = $1 AND state = 'RESERVED'`,
          [id],
        );
        if (!changed.rowCount) throw new Error('Only unclaimed reservations can be cancelled');
        await audit(client, 'UNSENT', id);
      });
    },
    suspend(kind: 'OPERATOR_SUSPENSION' | 'RESTORE_QUARANTINE') {
      return transaction(pool, async (client) => {
        const row = await deployment(client);
        let witnessRecorded = false;
        try {
          const directory = witnessDirectory(witness, row, true);
          if (!readWitness(directory, row.id, true).suspended)
            durableMarker(directory, 'suspended', '');
          witnessRecorded = true;
        } catch {
          // Preserve the database stop even when the independent marker cannot be written.
        }
        await client.query('UPDATE fg_inference.deployment SET suspended = true WHERE id=$1', [
          row.id,
        ]);
        await audit(client, kind, null, { witness: witnessRecorded ? 'RECORDED' : 'DEGRADED' });
      });
    },
    verifySuspended() {
      return transaction(pool, async (client) => {
        const row = await deployment(client);
        const event = (
          await client.query<{ witness: string }>(
            "SELECT details->>'witness' AS witness FROM fg_inference.event " +
              "WHERE kind='OPERATOR_SUSPENSION' ORDER BY id DESC LIMIT 1",
          )
        ).rows[0];
        if (
          !row.suspended ||
          event?.witness !== 'RECORDED' ||
          !readWitness(witnessDirectory(witness, row, true), row.id, true).suspended
        )
          throw new Error('Database and independent witness suspension are required');
      });
    },
    recoverDead(id: string, fencedContainer?: string) {
      return transaction(pool, async (client) => {
        const row = await deployment(client);
        const attempt = (
          await client.query<Attempt>(
            'SELECT * FROM fg_inference.attempt WHERE id = $1 FOR UPDATE',
            [id],
          )
        ).rows[0];
        if (
          attempt?.state !== 'SENDING' ||
          attempt.deployment_id !== row.id ||
          !attempt.worker_pid ||
          (fencedContainer
            ? !/^(?:container:[a-f0-9]{12}:[a-f0-9-]{36}|host:[a-f0-9]{32}:[a-f0-9-]{36}:[a-f0-9]{32})$/.test(
                fencedContainer,
              ) || attempt.worker_host !== fencedContainer
            : process.env['INFERENCE_CONTAINER_FENCE'] === '1' ||
              attempt.worker_host !== hostname())
        )
          throw new Error('Original local worker cannot be fenced');
        if (!fencedContainer)
          try {
            process.kill(attempt.worker_pid, 0);
            throw new Error('Original PID is still present; stop and reap the worker first');
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
          }
        const directory = witnessDirectory(witness, row, true);
        if (!readWitness(directory, row.id, true).suspended)
          durableMarker(directory, 'suspended', '');
        if (row.operating_sequence !== null) {
          let evidence = observedUsage(directory, row.id, id);
          if (evidence === null) {
            evidence = { completion: 'MISSING_OBSERVATION', cause: 'DEAD_WORKER_QUARANTINE' };
            durableMarker(directory, 'usage-' + id, JSON.stringify(evidence));
          }
          await client.query(
            'INSERT INTO fg_inference.usage_observation(attempt_id,evidence) VALUES ($1,$2)',
            [id, evidence],
          );
        }
        await client.query(
          "UPDATE fg_inference.attempt SET state = 'UNCERTAIN',finished_at = clock_timestamp() WHERE id = $1",
          [id],
        );
        await client.query('UPDATE fg_inference.deployment SET suspended = true WHERE id=$1', [
          row.id,
        ]);
        await audit(client, 'DEAD_WORKER_QUARANTINE', id, {
          fence: fencedContainer ?? 'LOCAL_PID',
        });
      });
    },
    async inspect() {
      return transaction(pool, async (client) => {
        const policy = await deployment(client);
        const lineage = (await client.query<Deployment>('SELECT * FROM fg_inference.deployment'))
          .rows;
        return {
          policy,
          unassigned: (await client.query('SELECT * FROM fg_inference.bucket ORDER BY name')).rows,
          groups: (
            await client.query(`SELECT g.access_group, sum(a.dispatches)::int AS dispatches
          FROM fg_inference.allowance a JOIN public.fg_grant g ON g.id = a.grant_id GROUP BY g.access_group ORDER BY 1`)
          ).rows,
          allowances: (
            await client.query(`SELECT g.slot,g.access_group,COALESCE(a.dispatches,0) AS dispatches
          FROM public.fg_grant g LEFT JOIN fg_inference.allowance a ON a.grant_id = g.id ORDER BY g.slot`)
          ).rows,
          attempts: (
            await client.query(`SELECT a.id,a.deployment_id,grant_id,workspace_id,workspace_generation,operation,state,reserved,reserved_at,
          claimed_at,worker_host,finished_at,input_tokens,output_tokens,actual_cost, a.policy, a.config_version,
          a.profile, a.model, a.region, a.prompt_version, a.schema_version, a.request_digest, u.evidence AS provider_usage
          FROM fg_inference.attempt a LEFT JOIN fg_inference.usage_observation u ON u.attempt_id = a.id ORDER BY reserved_at`)
          ).rows.map(
            (attempt: {
              id: string;
              deployment_id: string;
              policy: string;
              state: string;
              provider_usage: unknown;
            }) => {
              if (attempt.policy !== riskPolicy || attempt.provider_usage) return attempt;
              let providerUsage: unknown;
              try {
                const entry = lineage.find((row) => row.id === attempt.deployment_id);
                if (!entry) return attempt;
                providerUsage = observedUsage(
                  witnessDirectory(witness, entry, true, true),
                  entry.id,
                  attempt.id,
                );
              } catch {
                return attempt;
              }
              return providerUsage
                ? {
                    ...attempt,
                    provider_usage: providerUsage,
                    usage_source: 'UNSETTLED_EXTERNAL_WITNESS',
                  }
                : attempt;
            },
          ),
          expenditure: (
            await client.query(`SELECT count(*) FILTER (WHERE state <> 'UNSENT')::int AS debited_dispatches,
          COALESCE(sum(reserved) FILTER (WHERE state <> 'UNSENT'),0)::text AS debited_microusd,
          COALESCE(sum(actual_cost),0)::text AS measured_synthetic_microusd FROM fg_inference.attempt`)
          ).rows[0],
        };
      });
    },
  };
}
