import { analyzeExposure, hasDependencyCycle } from './dependencies.js';
import { dayNumber, isCalendarDate } from './dates.js';
import { calculateFunding, compareIds, findUncertainties } from './funding.js';
import { assertCents, MoneyError } from './money.js';
import type {
  DependencyEdge,
  FinancialSnapshot,
  FundingRequest,
  InputIssue,
  InvalidInput,
  ReasonCode,
  SnapshotEvaluation,
  TransferProposal,
} from './types.js';

class InputError extends Error {
  constructor(readonly issue: InputIssue) {
    super(issue.code);
    this.name = 'InputError';
  }
}

function fail(code: ReasonCode, path: string): never {
  throw new InputError({ code, path });
}

function record(value: unknown, path: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    fail('INVALID_SHAPE', path);
  return value as Record<string, unknown>;
}

function list(value: unknown, path: string): unknown[] {
  if (!Array.isArray(value)) fail('INVALID_SHAPE', path);
  return [...value];
}

function id(value: unknown, path: string): string {
  if (
    typeof value !== 'string' ||
    value.trim() !== value ||
    !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(value)
  )
    fail('INVALID_ID', path);
  return value;
}

function nullableId(value: unknown, path: string): string | null {
  return value === null ? null : id(value, path);
}

function boolean(value: unknown, path: string): boolean {
  if (typeof value !== 'boolean') fail('INVALID_SHAPE', path);
  return value;
}

function choice<const T extends string>(
  value: unknown,
  values: readonly T[],
  path: string,
  code: ReasonCode = 'INVALID_STATUS',
): T {
  for (const candidate of values) if (value === candidate) return candidate;
  return fail(code, path);
}

function money(value: unknown, path: string): number {
  try {
    assertCents(value);
  } catch (error) {
    if (error instanceof MoneyError) fail(error.code, path);
    throw error;
  }
  return value;
}

function version(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1)
    fail('INVALID_VERSION', path);
  return value;
}

function date(value: unknown, path: string): string {
  if (!isCalendarDate(value)) fail('INVALID_DATE', path);
  return value;
}

function nullableDate(value: unknown, path: string): string | null {
  return value === null ? null : date(value, path);
}

function scoped(raw: Record<string, unknown>, path: string, businessId: string) {
  const owner = id(raw['businessId'], `${path}.businessId`);
  if (owner !== businessId) fail('BUSINESS_MISMATCH', `${path}.businessId`);
  return { businessId: owner };
}

function currency(raw: Record<string, unknown>, path: string) {
  return choice(raw['currency'], ['USD'], `${path}.currency`, 'UNSUPPORTED_CURRENCY');
}

function byId<T extends { readonly id: string }>(items: T[]): T[] {
  return items.sort((a, b) => compareIds(a.id, b.id));
}

function parseSnapshot(input: unknown): FinancialSnapshot {
  const raw = record(input, 'snapshot');
  const businessId = id(raw['businessId'], 'snapshot.businessId');
  const usedIds = new Set([businessId]);
  function entityId(value: unknown, path: string): string {
    const parsed = id(value, path);
    if (usedIds.has(parsed)) fail('DUPLICATE_ID', path);
    usedIds.add(parsed);
    return parsed;
  }
  const asOf = date(raw['asOf'], 'snapshot.asOf');
  const horizonEnd = date(raw['horizonEnd'], 'snapshot.horizonEnd');
  if (dayNumber(horizonEnd) - dayNumber(asOf) !== 29)
    fail('INVALID_HORIZON', 'snapshot.horizonEnd');

  const projects = byId(
    list(raw['projects'], 'snapshot.projects').map((value, i) => {
      const path = `snapshot.projects[${i}]`;
      const item = record(value, path);
      return { id: entityId(item['id'], `${path}.id`), ...scoped(item, path, businessId) };
    }),
  );
  const projectIds = new Set(projects.map((item) => item.id));
  function reference(value: string | null, ids: ReadonlySet<string>, path: string): void {
    if (value !== null && !ids.has(value)) fail('UNKNOWN_REFERENCE', path);
  }
  const accounts = byId(
    list(raw['accounts'], 'snapshot.accounts').map((value, i) => {
      const path = `snapshot.accounts[${i}]`;
      const item = record(value, path);
      const projectId = nullableId(item['projectId'], `${path}.projectId`);
      reference(projectId, projectIds, `${path}.projectId`);
      const accountDate = date(item['asOf'], `${path}.asOf`);
      if (accountDate !== asOf) fail('ACCOUNT_DATE_MISMATCH', `${path}.asOf`);
      return {
        id: entityId(item['id'], `${path}.id`),
        ...scoped(item, path, businessId),
        projectId,
        currency: currency(item, path),
        asOf: accountDate,
        settledBalanceCents: money(item['settledBalanceCents'], `${path}.settledBalanceCents`),
        outgoingTransfersAllowed: boolean(
          item['outgoingTransfersAllowed'],
          `${path}.outgoingTransfersAllowed`,
        ),
      };
    }),
  );
  if (accounts.length === 0) fail('INVALID_SHAPE', 'snapshot.accounts');
  const accountIds = new Set(accounts.map((item) => item.id));
  const obligations = byId(
    list(raw['obligations'], 'snapshot.obligations').map((value, i) => {
      const path = `snapshot.obligations[${i}]`;
      const item = record(value, path);
      const projectId = id(item['projectId'], `${path}.projectId`);
      const fundingAccountId = id(item['fundingAccountId'], `${path}.fundingAccountId`);
      reference(projectId, projectIds, `${path}.projectId`);
      reference(fundingAccountId, accountIds, `${path}.fundingAccountId`);
      return {
        id: entityId(item['id'], `${path}.id`),
        ...scoped(item, path, businessId),
        projectId,
        fundingAccountId,
        currency: currency(item, path),
        outstandingAmountCents: money(
          item['outstandingAmountCents'],
          `${path}.outstandingAmountCents`,
        ),
        dueDate: nullableDate(item['dueDate'], `${path}.dueDate`),
        status: choice(item['status'], ['OPEN', 'PAID', 'CANCELLED'], `${path}.status`),
        mandatory: boolean(item['mandatory'], `${path}.mandatory`),
      };
    }),
  );
  const obligationIds = new Set(obligations.map((item) => item.id));
  const expectedReceipts = byId(
    list(raw['expectedReceipts'], 'snapshot.expectedReceipts').map((value, i) => {
      const path = `snapshot.expectedReceipts[${i}]`;
      const item = record(value, path);
      const projectId = id(item['projectId'], `${path}.projectId`);
      const destinationAccountId = id(item['destinationAccountId'], `${path}.destinationAccountId`);
      reference(projectId, projectIds, `${path}.projectId`);
      reference(destinationAccountId, accountIds, `${path}.destinationAccountId`);
      return {
        id: entityId(item['id'], `${path}.id`),
        ...scoped(item, path, businessId),
        projectId,
        destinationAccountId,
        currency: currency(item, path),
        amountCents: money(item['amountCents'], `${path}.amountCents`),
        expectedDate: nullableDate(item['expectedDate'], `${path}.expectedDate`),
        status: choice(item['status'], ['EXPECTED', 'RECEIVED', 'CANCELLED'], `${path}.status`),
      };
    }),
  );
  const milestones = byId(
    list(raw['milestones'], 'snapshot.milestones').map((value, i) => {
      const path = `snapshot.milestones[${i}]`;
      const item = record(value, path);
      const projectId = id(item['projectId'], `${path}.projectId`);
      reference(projectId, projectIds, `${path}.projectId`);
      const name = item['name'];
      if (typeof name !== 'string' || name.trim().length === 0 || name.length > 200)
        fail('INVALID_SHAPE', `${path}.name`);
      return {
        id: entityId(item['id'], `${path}.id`),
        ...scoped(item, path, businessId),
        projectId,
        name,
        targetDate: nullableDate(item['targetDate'], `${path}.targetDate`),
        status: choice(item['status'], ['PENDING', 'IN_PROGRESS', 'COMPLETED'], `${path}.status`),
      };
    }),
  );
  const nodeIds = {
    OBLIGATION: obligationIds,
    MILESTONE: new Set(milestones.map((item) => item.id)),
    RECEIPT: new Set(expectedReceipts.map((item) => item.id)),
  };
  const edgePairs = new Set<string>();
  const dependencies = byId(
    list(raw['dependencies'], 'snapshot.dependencies').map((value, i): DependencyEdge => {
      const path = `snapshot.dependencies[${i}]`;
      const item = record(value, path);
      const fromNodeType = choice(
        item['fromNodeType'],
        ['OBLIGATION', 'MILESTONE'],
        `${path}.fromNodeType`,
        'INVALID_DEPENDENCY',
      );
      const toNodeType = choice(
        item['toNodeType'],
        ['MILESTONE', 'RECEIPT'],
        `${path}.toNodeType`,
        'INVALID_DEPENDENCY',
      );
      if (fromNodeType === 'OBLIGATION' && toNodeType !== 'MILESTONE')
        fail('INVALID_DEPENDENCY', path);
      const fromNodeId = id(item['fromNodeId'], `${path}.fromNodeId`);
      const toNodeId = id(item['toNodeId'], `${path}.toNodeId`);
      reference(fromNodeId, nodeIds[fromNodeType], `${path}.fromNodeId`);
      reference(toNodeId, nodeIds[toNodeType], `${path}.toNodeId`);
      if (fromNodeId === toNodeId) fail('SELF_DEPENDENCY', path);
      const relationship = choice(
        item['relationship'],
        ['COMPLETION_PREREQUISITE'],
        `${path}.relationship`,
        'INVALID_DEPENDENCY',
      );
      const edgeId = entityId(item['id'], `${path}.id`);
      const scope = scoped(item, path, businessId);
      const key = `${fromNodeId}:${toNodeId}`;
      if (edgePairs.has(key)) fail('DUPLICATE_DEPENDENCY', path);
      edgePairs.add(key);
      // The only unsupported combination was rejected above.
      return {
        id: edgeId,
        ...scope,
        fromNodeId,
        toNodeId,
        fromNodeType,
        toNodeType,
        relationship,
      } as DependencyEdge;
    }),
  );
  if (hasDependencyCycle(dependencies)) fail('CYCLIC_DEPENDENCY', 'snapshot.dependencies');
  const evidence = byId(
    list(raw['evidence'], 'snapshot.evidence').map((value, i) => {
      const path = `snapshot.evidence[${i}]`;
      const item = record(value, path);
      const matchedObligationId = nullableId(
        item['matchedObligationId'],
        `${path}.matchedObligationId`,
      );
      reference(matchedObligationId, obligationIds, `${path}.matchedObligationId`);
      return {
        id: entityId(item['id'], `${path}.id`),
        ...scoped(item, path, businessId),
        matchedObligationId,
        status: choice(
          item['status'],
          ['PENDING_REVIEW', 'CONFIRMED', 'DISMISSED'],
          `${path}.status`,
        ),
        material: boolean(item['material'], `${path}.material`),
      };
    }),
  );
  const policy = record(raw['policy'], 'snapshot.policy');
  const reserveIds = new Set<string>();
  const reserves = list(policy['reserves'], 'snapshot.policy.reserves')
    .map((value, i) => {
      const path = `snapshot.policy.reserves[${i}]`;
      const item = record(value, path);
      const accountId = id(item['accountId'], `${path}.accountId`);
      reference(accountId, accountIds, `${path}.accountId`);
      if (reserveIds.has(accountId)) fail('DUPLICATE_RESERVE_POLICY', path);
      reserveIds.add(accountId);
      return {
        accountId,
        hardReserveCents: money(item['hardReserveCents'], `${path}.hardReserveCents`),
        softReserveCents: money(item['softReserveCents'], `${path}.softReserveCents`),
      };
    })
    .sort((a, b) => compareIds(a.accountId, b.accountId));
  for (const accountId of accountIds) {
    if (!reserveIds.has(accountId))
      fail('MISSING_RESERVE_POLICY', `snapshot.policy.reserves.${accountId}`);
  }
  const pairs = new Set<string>();
  const transferPermissions = list(
    policy['transferPermissions'],
    'snapshot.policy.transferPermissions',
  )
    .map((value, i) => {
      const path = `snapshot.policy.transferPermissions[${i}]`;
      const item = record(value, path);
      const sourceAccountId = id(item['sourceAccountId'], `${path}.sourceAccountId`);
      const destinationAccountId = id(item['destinationAccountId'], `${path}.destinationAccountId`);
      reference(sourceAccountId, accountIds, `${path}.sourceAccountId`);
      reference(destinationAccountId, accountIds, `${path}.destinationAccountId`);
      if (sourceAccountId === destinationAccountId) fail('INVALID_PERMISSION', path);
      const key = `${sourceAccountId}:${destinationAccountId}`;
      if (pairs.has(key)) fail('DUPLICATE_PERMISSION', path);
      pairs.add(key);
      return {
        sourceAccountId,
        destinationAccountId,
        allowed: boolean(item['allowed'], `${path}.allowed`),
      };
    })
    .sort(
      (a, b) =>
        compareIds(a.sourceAccountId, b.sourceAccountId) ||
        compareIds(a.destinationAccountId, b.destinationAccountId),
    );
  return {
    businessId,
    currency: currency(raw, 'snapshot'),
    version: version(raw['version'], 'snapshot.version'),
    asOf,
    horizonEnd,
    projects,
    accounts,
    obligations,
    expectedReceipts,
    milestones,
    dependencies,
    evidence,
    policy: {
      ...scoped(policy, 'snapshot.policy', businessId),
      currency: currency(policy, 'snapshot.policy'),
      version: version(policy['version'], 'snapshot.policy.version'),
      reserves,
      transferPermissions,
    },
  };
}

export function inputFailure(error: unknown, aggregatePath: string): InvalidInput {
  if (error instanceof InputError)
    return { valid: false, issues: [error.issue], selectionEligibility: 'BLOCKED' };
  if (error instanceof MoneyError)
    return {
      valid: false,
      issues: [{ code: error.code, path: aggregatePath }],
      selectionEligibility: 'BLOCKED',
    };
  // Programming errors must not be disguised as rejected user data.
  throw error;
}

/** Validates unknown input, canonicalizes copies, and computes a conservative portfolio baseline. */
export function evaluateSnapshot(input: unknown): SnapshotEvaluation {
  try {
    const snapshot = parseSnapshot(input);
    const funding = calculateFunding(snapshot);
    return {
      valid: true,
      snapshot,
      funding,
      exposure: analyzeExposure(snapshot, funding),
      uncertainties: findUncertainties(snapshot),
    };
  } catch (error) {
    return inputFailure(error, 'snapshot.aggregates');
  }
}

export function parseProposal(input: unknown, snapshot: FinancialSnapshot): TransferProposal {
  const raw = record(input, 'proposal');
  const accountIds = new Set(snapshot.accounts.map((item) => item.id));
  const transfers = list(raw['transfers'], 'proposal.transfers')
    .map((value, i) => {
      const path = `proposal.transfers[${i}]`;
      const item = record(value, path);
      const sourceAccountId = id(item['sourceAccountId'], `${path}.sourceAccountId`);
      const destinationAccountId = id(item['destinationAccountId'], `${path}.destinationAccountId`);
      if (!accountIds.has(sourceAccountId)) fail('UNKNOWN_REFERENCE', `${path}.sourceAccountId`);
      if (!accountIds.has(destinationAccountId))
        fail('UNKNOWN_REFERENCE', `${path}.destinationAccountId`);
      if (sourceAccountId === destinationAccountId) fail('SAME_ACCOUNT_TRANSFER', path);
      const amountCents = money(item['amountCents'], `${path}.amountCents`);
      if (amountCents === 0) fail('INVALID_TRANSFER_AMOUNT', `${path}.amountCents`);
      return { sourceAccountId, destinationAccountId, amountCents };
    })
    .sort(
      (a, b) =>
        compareIds(a.sourceAccountId, b.sourceAccountId) ||
        compareIds(a.destinationAccountId, b.destinationAccountId) ||
        a.amountCents - b.amountCents,
    );
  if (transfers.length === 0) fail('EMPTY_PLAN', 'proposal.transfers');
  return { transfers };
}

export function parseFundingRequest(input: unknown, snapshot: FinancialSnapshot): FundingRequest {
  const raw = record(input, 'request');
  const destinationAccountId = id(raw['destinationAccountId'], 'request.destinationAccountId');
  if (!snapshot.accounts.some((account) => account.id === destinationAccountId))
    fail('UNKNOWN_REFERENCE', 'request.destinationAccountId');
  return { destinationAccountId };
}
