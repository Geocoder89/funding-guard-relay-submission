import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { z } from 'zod';
import { profile } from '../application/bedrock.js';
import { model, region, cost, sha } from './policy.js';
import type { CommandIdentity } from './policy.js';

export const riskPolicy = 'mvp-estimated-risk-v1';
export const riskReservation = 240_000n;
export const riskDispatches = 40;
export const riskCeiling = 9_600_000n;
export const verificationDispatches = 4;
export const riskBuckets = { OWNER_LATER: 12, FRIEND: 8, RELAY: 12, CONTINGENCY: 4 } as const;
export type RiskBucket = keyof typeof riskBuckets;

const windowGrant = z.strictObject({
  id: z.uuid(),
  grantGeneration: z.int().min(1).max(2147483647),
  workspaceGeneration: z.int().min(1).max(2147483647),
  calls: z.int().min(1).max(12),
});
const externalGrant = windowGrant.extend({
  accessGroup: z.enum(['FRIEND', 'RELAY']),
});
const operatingWindow = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('OWNER'), grants: z.array(windowGrant).length(1) }),
  z.strictObject({
    kind: z.literal('FRIEND'),
    grants: z.array(windowGrant).min(1).max(3),
    acceptanceOf: z.uuid(),
  }),
  z.strictObject({
    kind: z.literal('EXTERNAL'),
    grants: z.array(externalGrant).min(2).max(7),
    acceptanceOf: z.uuid(),
  }),
  z.strictObject({
    kind: z.literal('RELAY'),
    grants: z.array(windowGrant).min(1).max(4),
    acceptanceOf: z.uuid(),
  }),
]);
export type OperatingWindow = z.infer<typeof operatingWindow>;
type NamedGrant = OperatingWindow['grants'][number];

// An external window names each grant's actual group. Legacy windows retain
// their original wire representation and approval digest.
export function windowGrantGroup(kind: OperatingWindow['kind'] | null, grant: NamedGrant) {
  if (kind === 'EXTERNAL')
    return 'accessGroup' in grant &&
      (grant.accessGroup === 'FRIEND' || grant.accessGroup === 'RELAY')
      ? grant.accessGroup
      : null;
  return 'accessGroup' in grant ? null : kind;
}

export function windowAllocation(window: OperatingWindow) {
  const allocation = { OWNER: 0, FRIEND: 0, RELAY: 0 };
  for (const grant of window.grants) {
    const group = windowGrantGroup(window.kind, grant);
    if (!group) throw new Error('Invalid operating grant group');
    allocation[group] += grant.calls;
  }
  return allocation;
}

function validWindow(window: OperatingWindow, start: number, end: number) {
  if (new Set(window.grants.map((grant) => grant.id)).size !== window.grants.length) return false;
  const allocation = windowAllocation(window);
  if (
    allocation.OWNER > 3 ||
    allocation.FRIEND > riskBuckets.FRIEND ||
    allocation.RELAY > riskBuckets.RELAY
  )
    return false;
  if (window.kind !== 'EXTERNAL') return true;
  const friends = window.grants.filter((grant) => grant.accessGroup === 'FRIEND').length;
  const relays = window.grants.length - friends;
  return (
    friends >= 1 && friends <= 3 && relays >= 1 && relays <= 4 && end - start <= 7 * 86_400_000
  );
}

const approvalSchema = z.strictObject({
  version: z.literal(riskPolicy),
  ownerAcceptedEstimate: z.literal(true),
  deploymentId: z.uuid(),
  continuationOf: z.uuid().optional(),
  window: operatingWindow.optional(),
  accountId: z.string().regex(/^[0-9]{12}$/),
  region: z.literal(region),
  model: z.literal(model),
  profile: z.literal(profile),
  reviewedAt: z.iso.datetime(),
  startsAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
  contextPlanningTokens: z.literal(200_000),
  inputMicroUsdPerMillion: z.literal(1_100_000),
  outputMicroUsdPerMillion: z.literal(5_500_000),
  reservationMicroUsd: z.literal(240_000),
  dispatchCeiling: z.literal(40),
  monetaryCeilingMicroUsd: z.literal(9_600_000),
  initialDispatchCeiling: z.literal(4),
  configVersion: z.literal('standard-converse-v1'),
});

export function riskApproval(value: unknown) {
  const data = approvalSchema.parse(value);
  const start = Date.parse(data.startsAt);
  const end = Date.parse(data.expiresAt);
  const reviewed = Date.parse(data.reviewedAt);
  if (
    data.continuationOf === data.deploymentId ||
    !(reviewed <= start && start < end && end - reviewed <= 30 * 86_400_000)
  )
    throw new Error('Risk approval requires a fixed reviewed window of at most 30 days');
  if (data.window && (!data.continuationOf || !validWindow(data.window, start, end)))
    throw new Error(
      'Risk approval requires valid named operating allocations and an external window of at most seven days',
    );
  return { data: Object.freeze(data), digest: sha(JSON.stringify(data)) };
}
export type RiskApproval = ReturnType<typeof riskApproval>;
export type LiveAuthorization = {
  kind: 'estimated-risk';
  approval: RiskApproval;
  stillApproved?: () => Promise<boolean>;
};

export async function readApprovedRisk(path: string) {
  const fd = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = await fd.stat();
    // The production policy must be root-staged and readable by the broker group,
    // with no writable group or other access. No environment can substitute for it.
    if (!stat.isFile() || stat.uid !== 0 || (stat.mode & 0o777) !== 0o440 || stat.size > 4096)
      throw new Error('A protected approved risk file is required');
    return riskApproval(JSON.parse(await fd.readFile('utf8')));
  } finally {
    await fd.close();
  }
}

export function riskProof(approval: RiskApproval, command: CommandIdentity, now: Date) {
  const { data } = approval;
  if (
    now.getTime() < Date.parse(data.startsAt) ||
    now.getTime() >= Date.parse(data.expiresAt) ||
    command.origin !== 'BEDROCK' ||
    command.profile !== data.profile ||
    command.model !== data.model ||
    command.region !== data.region ||
    command.configVersion !== data.configVersion ||
    command.maxOutput !== (command.operation === 'EXTRACTION' ? 2048 : 1024)
  )
    return null;
  const maximumCost = cost(data.contextPlanningTokens, command.maxOutput);
  if (maximumCost > riskReservation) return null;
  return {
    ...command,
    policy: riskPolicy,
    approvalDigest: approval.digest,
    expires: new Date(Math.min(Date.parse(data.expiresAt), now.getTime() + 30_000)),
    // Accepted operational post-response thresholds are independent of the estimate.
    maxInput: command.operation === 'EXTRACTION' ? 4096 : 8192,
    maximumCost,
  };
}
