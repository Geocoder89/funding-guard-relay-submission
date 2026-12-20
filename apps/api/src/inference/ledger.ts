import { randomUUID } from 'node:crypto';
import { hostname } from 'node:os';
import { readFileSync } from 'node:fs';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { lockGrant, transaction } from '../access/control.js';
import { cost, hashSchema, reservation, sha, uuid, validProof } from './policy.js';
import type { CommandIdentity, CostBound } from './policy.js';
import {
  durableMarker,
  readWitness,
  verifyOperatingInventory,
  verifyWitnessAttempts,
  witnessDirectory,
} from './witness.js';
import { riskProof, riskPolicy, riskReservation, riskBuckets, windowGrantGroup } from './risk.js';
import type { LiveAuthorization, OperatingWindow, RiskApproval } from './risk.js';

export const failureCodes = [
  'ACCESS',
  'CLOSED',
  'QUOTA',
  'BUSY',
  'PREVIOUS',
  'BOUND',
  'MISMATCH',
  'UNKNOWN',
] as const;
export type FailureCode = (typeof failureCodes)[number];
export class InferenceDenied extends Error {
  constructor(readonly code: FailureCode) {
    super(code);
  }
}
const deny = (reason: FailureCode): never => {
  throw new InferenceDenied(reason);
};
export const sessionScope = z.strictObject({
  grant: uuid,
  workspace: uuid,
  generation: z.number().int().positive().max(2147483647),
  digest: hashSchema,
});
export type SessionScope = z.infer<typeof sessionScope>;

const sessionBinding = (scope: SessionScope) => sha('fg-inference:' + scope.digest);

type Group = 'OWNER' | 'FRIEND' | 'RELAY';
export interface Deployment {
  id: string;
  predecessor_id: string | null;
  starts_at: Date;
  ends_at: Date;
  dispatch_ceiling: number;
  monetary_ceiling: string;
  reservation: string;
  policy: string;
  approval_digest: string | null;
  eligible_dispatches: number | null;
  suspended: boolean;
  operating_sequence: number | null;
  operating_kind: OperatingWindow['kind'] | null;
  operating_grants: OperatingWindow['grants'] | null;
}
export interface Attempt {
  id: string;
  deployment_id: string;
  grant_id: string;
  workspace_id: string;
  workspace_generation: number;
  session_binding: Buffer;
  operation: string;
  request_digest: string;
  intent_digest: string;
  profile: string;
  model: string;
  region: string;
  prompt_version: string;
  schema_version: string;
  policy: string;
  approval_digest: string | null;
  config_version: string;
  proof_expires_at: Date;
  max_input: number;
  max_output: number;
  maximum_cost: string;
  reserved: string;
  state: string;
  worker_pid: number | null;
  worker_host: string | null;
}
export async function deployment(client: PoolClient) {
  // A stable lock also serializes insertion of the next window.
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended('fg_inference:lineage', 0))");
  const row = (
    await client.query<Deployment>(
      'SELECT * FROM fg_inference.deployment ORDER BY operating_sequence NULLS FIRST, singleton DESC FOR UPDATE',
    )
  ).rows.at(-1);
  if (!row) return deny('CLOSED');
  return row;
}
const dbNow = async (client: PoolClient) =>
  (await client.query<{ now: Date }>('SELECT clock_timestamp() AS now')).rows[0]!.now;

export async function audit(
  client: PoolClient,
  kind: string,
  attempt: string | null,
  details = {},
) {
  await client.query('INSERT INTO fg_inference.event(kind,attempt_id,details) VALUES ($1,$2,$3)', [
    kind,
    attempt,
    details,
  ]);
}

export async function verifyOperatingHistory(
  client: PoolClient,
  directory: string,
  row: Deployment,
  root = false,
) {
  const { rows } = await client.query<Deployment>(
    'SELECT * FROM fg_inference.deployment ORDER BY operating_sequence NULLS FIRST, singleton DESC',
  );
  if (rows.at(-1)?.id !== row.id || rows.length !== (row.operating_sequence ?? 0) + 2)
    throw new Error('Operating lineage is incomplete');
  verifyOperatingInventory(directory, row.operating_sequence ?? 0);
  const attempts = (
    await client.query<{
      id: string;
      deployment_id: string;
      state: string;
      claimed_at: Date | null;
    }>('SELECT id,deployment_id,state,claimed_at FROM fg_inference.attempt')
  ).rows;
  for (const [index, entry] of rows.entries()) {
    if (
      (index === 0
        ? entry.predecessor_id !== null
        : entry.predecessor_id !== rows[index - 1]?.id) ||
      entry.operating_sequence !== (index < 2 ? null : index - 1)
    )
      throw new Error('Operating predecessor does not match');
    const path = witnessDirectory(directory, entry, root, true);
    if (
      readWitness(path, entry.id, root).suspended !== entry.suspended ||
      (entry.id !== row.id && !entry.suspended)
    )
      throw new Error('Operating suspension does not match witness');
    verifyWitnessAttempts(
      path,
      index >= 2,
      attempts.filter((attempt) => attempt.deployment_id === entry.id),
      index === 0,
    );
  }
  return attempts;
}

function matchesWindow(row: Deployment, approval: RiskApproval) {
  const authorized = approval.data.window;
  if (!authorized) return row.operating_sequence == null;
  return (
    row.operating_sequence !== null &&
    row.operating_kind === authorized.kind &&
    row.operating_grants?.length === authorized.grants.length &&
    row.operating_grants.every((grant, index) => {
      const expected = authorized.grants[index];
      const group = windowGrantGroup(row.operating_kind, grant);
      return (
        expected &&
        group !== null &&
        group === windowGrantGroup(authorized.kind, expected) &&
        grant.id === expected.id &&
        grant.calls === expected.calls &&
        grant.grantGeneration === expected.grantGeneration &&
        grant.workspaceGeneration === expected.workspaceGeneration
      );
    })
  );
}

async function verifyWitness(client: PoolClient, directory: string, row: Deployment, root = false) {
  if (row.operating_sequence != null) {
    await verifyOperatingHistory(client, directory, row, root);
    return !row.suspended;
  }
  const { claims, suspended } = readWitness(witnessDirectory(directory, row, root), row.id, root);
  const { rows } = await client.query<{ id: string }>(
    'SELECT id FROM fg_inference.attempt WHERE claimed_at IS NOT NULL',
  );
  const known = new Set(rows.map((row) => row.id));
  return !suspended && claims.length === known.size && claims.every((claim) => known.has(claim));
}

export async function verifyLiveStartup(
  pool: Pool,
  witness: string,
  approval: RiskApproval,
  root = false,
) {
  await transaction(pool, async (client) => {
    const row = await deployment(client);
    if (
      row.suspended ||
      !matchesWindow(row, approval) ||
      row.policy !== riskPolicy ||
      row.id !== approval.data.deploymentId ||
      row.predecessor_id !== (approval.data.continuationOf ?? null) ||
      row.approval_digest !== approval.digest ||
      !(await verifyWitness(client, witness, row, root))
    )
      throw new Error('Live deployment and witness do not match the protected approval');
  });
}

async function lockedActive(
  pool: Pool,
  witness: string,
  scope: SessionScope,
  action: (client: PoolClient, row: Deployment, now: Date, group: Group) => Promise<string>,
) {
  const outcome = await transaction(pool, async (client) => {
    const row = await deployment(client);
    if (row.suspended) return null;
    let verified = false;
    try {
      verified = await verifyWitness(client, witness, row);
    } catch {
      // Missing or inconsistent external state must never enable a send.
    }
    if (!verified) {
      await client.query('UPDATE fg_inference.deployment SET suspended = true WHERE id = $1', [
        row.id,
      ]);
      await audit(client, 'WITNESS_FENCE', null);
      return null;
    }
    // All governance writers lock deployment first. Invite operations only lock the grant.
    await lockGrant(client, scope.grant);
    const now = await dbNow(client);
    if (now < row.starts_at || now >= row.ends_at) return null;
    const auth = (
      await client.query<{ access_group: Group; grant_generation: number }>(
        `SELECT g.access_group, g.generation AS grant_generation FROM public.fg_session s
       JOIN public.fg_grant g ON g.id = s.grant_id
       JOIN public.fg_workspace w ON w.id = g.workspace_id
       WHERE s.digest = $1 AND g.id = $2 AND w.id = $3 AND w.generation = $4
         AND w.active AND g.revoked_at IS NULL AND s.grant_generation = g.generation
         AND s.workspace_generation = w.generation
         AND LEAST(g.expires_at, s.expires_at, s.idle_until) > $5`,
        [Buffer.from(scope.digest, 'hex'), scope.grant, scope.workspace, scope.generation, now],
      )
    ).rows[0];
    if (
      !auth ||
      (row.operating_sequence != null &&
        !row.operating_grants?.some(
          (grant) =>
            windowGrantGroup(row.operating_kind, grant) === auth.access_group &&
            grant.id === scope.grant &&
            grant.grantGeneration === auth.grant_generation &&
            grant.workspaceGeneration === scope.generation,
        ))
    )
      return deny('ACCESS');
    return action(client, row, now, auth.access_group);
  });
  return outcome ?? deny('CLOSED');
}

function workerHost() {
  if (['offline-host-mock', 'live-host'].includes(process.env['INFERENCE_BROKER_MODE'] ?? '')) {
    const value = [
      readFileSync('/etc/machine-id', 'utf8').trim(),
      readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim(),
      process.env['INVOCATION_ID'] ?? '',
    ];
    if (
      !/^[a-f0-9]{32}$/.test(value[0]!) ||
      !/^[a-f0-9-]{36}$/.test(value[1]!) ||
      !/^[a-f0-9]{32}$/.test(value[2]!)
    )
      throw new Error('systemd host process identity required');
    return 'host:' + value.join(':');
  }
  return process.env['INFERENCE_CONTAINER_FENCE'] === '1'
    ? 'container:' + hostname() + ':' + randomUUID()
    : hostname();
}
export const worker = { pid: process.pid, host: workerHost() };
export interface UsageObservation {
  evidence: object;
  bounded: { input: number; output: number } | null;
}
function markSuspended(witness: string, row: Deployment) {
  try {
    const directory = witnessDirectory(witness, row);
    if (!readWitness(directory, row.id).suspended) durableMarker(directory, 'suspended', '');
    return 'RECORDED';
  } catch {
    return 'DEGRADED';
  }
}

export function createInferenceLedger(
  pool: Pool,
  witness: string,
  authority: CostBound | LiveAuthorization,
) {
  const origin = typeof authority === 'function' ? 'MOCK' : 'BEDROCK';
  const authorize = async (command: CommandIdentity, row: Deployment, now: Date) => {
    if (command.origin !== origin) return deny('BOUND');
    if (typeof authority === 'function') {
      const proof = authority(command, now);
      if (
        !validProof(proof, command, now) ||
        proof.policy !== row.policy ||
        BigInt(row.reservation) !== reservation ||
        row.approval_digest !== null
      )
        return deny('BOUND');
      return { ...proof, approvalDigest: null };
    }
    const { approval } = authority;
    const proof = riskProof(approval, command, now);
    if (
      !proof ||
      !matchesWindow(row, approval) ||
      row.policy !== riskPolicy ||
      row.id !== approval.data.deploymentId ||
      row.predecessor_id !== (approval.data.continuationOf ?? null) ||
      proof.approvalDigest !== row.approval_digest ||
      BigInt(row.reservation) !== riskReservation ||
      row.starts_at.getTime() !== Date.parse(approval.data.startsAt) ||
      row.ends_at.getTime() !== Date.parse(approval.data.expiresAt) ||
      (authority.stillApproved && !(await authority.stillApproved()))
    )
      return deny('BOUND');
    return proof;
  };
  return {
    origin,
    reserve(scope: SessionScope, logicalIntent: string, command: CommandIdentity) {
      return lockedActive(pool, witness, scope, async (client, row, now, group) => {
        const proof = await authorize(command, row, now);
        const { rowCount } = await client.query(
          `SELECT id FROM fg_inference.attempt WHERE (deployment_id = $1 OR $6::boolean) AND workspace_id = $2
           AND workspace_generation = $3 AND operation = $4 AND intent_digest = $5`,
          [
            row.id,
            scope.workspace,
            scope.generation,
            command.operation,
            logicalIntent,
            row.operating_sequence != null,
          ],
        );
        if (rowCount) return deny('PREVIOUS');
        const caps = (
          await client.query<{ own: number; group_limit: number }>(
            `SELECT COALESCE(max(a.dispatches) FILTER (WHERE g.id = $1), 0)::int AS own,
            COALESCE(sum(a.dispatches), 0)::int AS group_limit FROM fg_inference.allowance a
            JOIN public.fg_grant g ON g.id = a.grant_id WHERE g.access_group = $2`,
            [scope.grant, group],
          )
        ).rows[0]!;
        const spent = (
          await client.query<{
            dispatches: number;
            money: string;
            own: number;
            group_used: number;
            busy: boolean;
          }>(
            `SELECT count(*)::int AS dispatches, COALESCE(sum(reserved), 0)::text AS money,
           count(*) FILTER (WHERE grant_id = $1)::int AS own,
           count(*) FILTER (WHERE access_group = $2)::int AS group_used,
           COALESCE(bool_or(state IN ('RESERVED','SENDING')),false) AS busy
           FROM fg_inference.attempt WHERE state <> 'UNSENT'`,
            [scope.grant, group],
          )
        ).rows[0]!;
        if (row.operating_sequence != null) {
          if (row.operating_kind === 'OWNER') {
            const used = (
              await client.query<{ count: number }>(
                `SELECT count(*)::int AS count FROM fg_inference.attempt a
               JOIN fg_inference.deployment d ON d.id=a.deployment_id
               WHERE d.operating_kind='OWNER' AND a.state <> 'UNSENT'`,
              )
            ).rows[0]!.count;
            if (command.operation !== (used === 0 ? 'EXTRACTION' : 'NARRATIVE_V2'))
              return deny('ACCESS');
          }
          const windowGrant = row.operating_grants?.find((grant) => grant.id === scope.grant);
          const windowSpent = (
            await client.query<{ window: number; grant: number }>(
              'SELECT count(*)::int AS "window", count(*) FILTER (WHERE grant_id = $2)::int AS "grant" ' +
                "FROM fg_inference.attempt WHERE deployment_id = $1 AND state <> 'UNSENT'",
              [row.id, scope.grant],
            )
          ).rows[0]!;
          if (
            !windowGrant ||
            windowSpent.grant >= windowGrant.calls ||
            windowSpent.window >= (row.eligible_dispatches ?? 0) ||
            (group === 'FRIEND' && spent.group_used >= riskBuckets.FRIEND) ||
            (group === 'RELAY' && spent.group_used >= riskBuckets.RELAY) ||
            spent.dispatches >= row.dispatch_ceiling ||
            BigInt(spent.money) + BigInt(row.reservation) > BigInt(row.monetary_ceiling)
          )
            return deny('QUOTA');
        } else if (
          spent.own >= caps.own ||
          spent.group_used >= caps.group_limit ||
          spent.dispatches >= (row.eligible_dispatches ?? row.dispatch_ceiling) ||
          BigInt(spent.money) + BigInt(row.reservation) > BigInt(row.monetary_ceiling)
        )
          return deny('QUOTA');
        if (spent.busy) return deny('BUSY');
        const id = randomUUID();
        await client.query(
          `INSERT INTO fg_inference.attempt
           (id,deployment_id,grant_id,workspace_id,workspace_generation,access_group,session_binding,
            operation,intent_digest,request_digest,profile,model,region,prompt_version,schema_version,
            policy,proof_expires_at,max_input,max_output,maximum_cost,reserved,approval_digest,config_version)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23)`,
          [
            id,
            row.id,
            scope.grant,
            scope.workspace,
            scope.generation,
            group,
            Buffer.from(sessionBinding(scope), 'hex'),
            command.operation,
            logicalIntent,
            proof.digest,
            proof.profile,
            proof.model,
            proof.region,
            proof.prompt,
            proof.schema,
            proof.policy,
            proof.expires,
            proof.maxInput,
            proof.maxOutput,
            proof.maximumCost.toString(),
            row.reservation,
            proof.approvalDigest,
            proof.configVersion,
          ],
        );
        if (row.operating_sequence != null)
          durableMarker(witnessDirectory(witness, row), 'reserve-' + id, '');
        await audit(client, 'RESERVED', id);
        return id;
      });
    },
    claim(id: string, scope: SessionScope, logicalIntent: string, command: CommandIdentity) {
      return lockedActive(pool, witness, scope, async (client, row, now) => {
        const attempt = (
          await client.query<Attempt>(
            'SELECT * FROM fg_inference.attempt WHERE id = $1 FOR UPDATE',
            [id],
          )
        ).rows[0];
        if (
          !attempt ||
          attempt.deployment_id !== row.id ||
          attempt.grant_id !== scope.grant ||
          attempt.workspace_id !== scope.workspace ||
          attempt.workspace_generation !== scope.generation ||
          attempt.session_binding.toString('hex') !== sessionBinding(scope) ||
          attempt.intent_digest !== logicalIntent ||
          attempt.request_digest !== command.digest ||
          attempt.operation !== command.operation
        )
          return deny('MISMATCH');
        if (attempt.state !== 'RESERVED') return deny('PREVIOUS');
        const proof = await authorize(command, row, now);
        if (
          now >= attempt.proof_expires_at ||
          proof.policy !== attempt.policy ||
          proof.policy !== row.policy ||
          proof.approvalDigest !== attempt.approval_digest ||
          proof.configVersion !== attempt.config_version ||
          proof.profile !== attempt.profile ||
          proof.model !== attempt.model ||
          proof.region !== attempt.region ||
          proof.prompt !== attempt.prompt_version ||
          proof.schema !== attempt.schema_version ||
          proof.maxInput !== attempt.max_input ||
          proof.maxOutput !== attempt.max_output ||
          proof.maximumCost !== BigInt(attempt.maximum_cost) ||
          proof.maximumCost > BigInt(attempt.reserved)
        )
          return deny('BOUND');
        await client.query(
          `UPDATE fg_inference.attempt
          SET state = 'SENDING', claimed_at = clock_timestamp(), worker_pid = $2, worker_host = $3 WHERE id = $1`,
          [id, worker.pid, worker.host],
        );
        await audit(client, 'SENDING', id);
        // Before COMMIT, write independently durable evidence. Orphan witnesses quarantine the
        // deployment. The caller sends only after COMMIT acknowledgement, never after ambiguity.
        durableMarker(witnessDirectory(witness, row), 'claim-' + id, '');
        return id;
      });
    },
    async suspendSending(id: string) {
      await transaction(pool, async (client) => {
        const row = await deployment(client);
        if (
          !(
            await client.query(
              "SELECT id FROM fg_inference.attempt WHERE id = $1 AND deployment_id = $2 AND state = 'SENDING'",
              [id, row.id],
            )
          ).rowCount
        )
          return;
        const marker = markSuspended(witness, row);
        await client.query('UPDATE fg_inference.deployment SET suspended = true WHERE id = $1', [
          row.id,
        ]);
        await audit(client, 'WORKER_TIMEOUT', id, { witness: marker });
      });
    },
    async settle(
      id: string,
      usage: { input: number; output: number } | null,
      observation?: UsageObservation,
    ) {
      const writeUsage = (row: Parameters<typeof witnessDirectory>[1]) => {
        try {
          durableMarker(
            witnessDirectory(witness, row),
            'usage-' + uuid.parse(id),
            JSON.stringify(observation?.evidence ?? { completion: 'MISSING_OBSERVATION' }),
          );
          return 'RECORDED';
        } catch {
          return 'DEGRADED';
        }
      };
      // Keep the existing legacy outage behavior. Operating windows serialize
      // witness settlement with other ledger actions to avoid a false mismatch.
      let usageWitness = 'NOT_APPLICABLE';
      if (typeof authority !== 'function' && !authority.approval.data.window) {
        const { data, digest } = authority.approval;
        usageWitness = writeUsage({
          id: data.deploymentId,
          predecessor_id: data.continuationOf ?? null,
          approval_digest: digest,
        });
      }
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
          attempt.worker_pid !== worker.pid ||
          attempt.worker_host !== worker.host
        )
          return deny('UNKNOWN');
        const live = attempt.policy === riskPolicy;
        if (live) {
          if (row.operating_sequence != null) usageWitness = writeUsage(row);
          await client.query(
            'INSERT INTO fg_inference.usage_observation(attempt_id,evidence) VALUES ($1,$2)',
            [id, observation?.evidence ?? { completion: 'MISSING_OBSERVATION' }],
          );
          usage = usageWitness === 'RECORDED' ? (observation?.bounded ?? null) : null;
        }
        if (
          usage &&
          Number.isSafeInteger(usage.input) &&
          usage.input >= 0 &&
          usage.input <= attempt.max_input &&
          Number.isSafeInteger(usage.output) &&
          usage.output >= 0 &&
          usage.output <= attempt.max_output &&
          cost(usage.input, usage.output) <= BigInt(attempt.reserved)
        ) {
          await client.query(
            `UPDATE fg_inference.attempt SET state = 'ACCOUNTED',finished_at = clock_timestamp(),
            input_tokens = $2, output_tokens = $3, actual_cost = $4 WHERE id = $1`,
            [id, usage.input, usage.output, cost(usage.input, usage.output).toString()],
          );
          await audit(client, 'ACCOUNTED', id);
          return true;
        }
        await client.query(
          "UPDATE fg_inference.attempt SET state = 'UNCERTAIN',finished_at = clock_timestamp() WHERE id = $1",
          [id],
        );
        await client.query('UPDATE fg_inference.deployment SET suspended = true WHERE id = $1', [
          row.id,
        ]);
        const marker = markSuspended(witness, row);
        await audit(client, 'UNCERTAIN', id, { witness: marker, usageWitness });
        return false;
      });
    },
  };
}
