import { readFile, stat } from 'node:fs/promises';
import { createDatabaseClient } from '../persistence/client.js';
import { createServices } from '../application/services.js';
import { fail } from '../application/errors.js';
import type { Ingress, StorageGuard } from '../operations/guards.js';
import type { HostedInference } from '../inference/providers.js';
import type { Control, ExternalSessionIdleHours, WorkspaceIdentity } from './control.js';
import { controlPool, createControl, tokenPattern } from './control.js';
import type { ExtractionProvider } from '../application/extraction-provider.js';
import type { NarrativeProvider } from '../application/narrative-runtime.js';

export function deploymentDeadline(value: string | undefined) {
  if (!value || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value))
    throw new Error('A UTC deployment deadline is required');
  const deadline = new Date(value);
  if (
    !Number.isFinite(deadline.getTime()) ||
    deadline.toISOString().replace('.000Z', 'Z') !== value.replace('.000Z', 'Z')
  )
    throw new Error('Invalid deployment deadline');
  return deadline;
}

export function databaseTarget(value: string | undefined) {
  if (!value) throw new Error('Missing hosted database configuration');
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('Invalid hosted database configuration');
  }
  if (
    !['postgres:', 'postgresql:'].includes(url.protocol) ||
    !url.username ||
    !url.password ||
    !url.hostname ||
    !/^\/[a-z][a-z0-9_]{0,62}$/.test(url.pathname) ||
    url.search ||
    url.hash
  )
    throw new Error('Invalid hosted database configuration');
  return url;
}

export function workspaceCapacity(value: string | undefined) {
  if (!value || !/^[1-9][0-9]*$/.test(value) || !Number.isSafeInteger(Number(value)))
    throw new Error('An explicit approved workspace limit is required');
  return Number(value);
}

export function externalSessionIdleHours(value: string | undefined): ExternalSessionIdleHours {
  if (value === undefined || value === '4') return 4;
  if (value === '168') return 168;
  throw new Error('Invalid external session inactivity limit');
}

export function hostedConfig(env: NodeJS.ProcessEnv) {
  const source = env['HOSTED_ORIGIN'];
  let origin: URL;
  try {
    origin = new URL(source ?? '');
  } catch {
    throw new Error('A canonical HTTPS origin is required');
  }
  if (origin.protocol !== 'https:' || origin.origin !== source)
    throw new Error('A canonical HTTPS origin is required');
  const cursorKey = env['HOSTED_CURSOR_KEY'];
  const registryFile = env['HOSTED_DATABASES_FILE'];
  if (!cursorKey || !tokenPattern.test(cursorKey) || !registryFile)
    throw new Error('Hosted cursor key and database registry are required');
  return {
    origin: origin.origin,
    cursorKey,
    registryFile,
    capacity: workspaceCapacity(env['HOSTED_MAX_WORKSPACES']),
    deadline: deploymentDeadline(env['HOSTED_DEADLINE']),
    externalIdleHours: externalSessionIdleHours(env['HOSTED_EXTERNAL_SESSION_IDLE_HOURS']),
    controlUrl: databaseTarget(env['HOSTED_CONTROL_URL']),
  };
}

export async function readRegistryFile(path: string) {
  const info = await stat(path);
  if (!info.isFile() || (info.mode & 0o077) !== 0 || info.size > 32768)
    throw new Error('A private workspace credential file is required');
  let value: unknown;
  try {
    value = JSON.parse(await readFile(path, 'utf8'));
  } catch {
    throw new Error('Invalid workspace credential file');
  }
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Invalid workspace credential file');
  const entries = Object.entries(value);
  if (entries.length < 1) throw new Error('Invalid workspace count');
  return new Map(
    entries.map(([key, url]) => {
      if (!/^[a-z][a-z0-9_]{0,31}$/.test(key) || typeof url !== 'string')
        throw new Error('Invalid workspace credential entry');
      return [key, databaseTarget(url)];
    }),
  );
}

export async function openWorkspaceRegistry(
  control: Control,
  credentials: ReadonlyMap<string, URL>,
  controlUrl: URL,
  capacity: number,
  extraction?: ExtractionProvider,
  narrative?: NarrativeProvider,
  extractionDeadline?: number,
  storage?: StorageGuard,
) {
  const rows = await control.registry();
  if (!rows.length || rows.length !== credentials.size || rows.length > capacity)
    throw new Error('Hosted workspace registry is incomplete');
  // Deployment uses one PostgreSQL cluster, distinct database names and distinct runtime logins.
  const databases = new Set([controlUrl.pathname]);
  const roles = new Set([controlUrl.username]);
  const entries = new Map<
    string,
    {
      workspace: WorkspaceIdentity;
      client: ReturnType<typeof createDatabaseClient>;
      services: ReturnType<typeof createServices>;
    }
  >();
  const close = async () => {
    await Promise.all([...entries.values()].map(({ client }) => client.$disconnect()));
  };
  try {
    for (const workspace of rows) {
      const url = credentials.get(workspace.database_key);
      if (
        !url ||
        url.host !== controlUrl.host ||
        databases.has(url.pathname) ||
        roles.has(url.username)
      )
        throw new Error('Hosted workspaces require distinct databases and runtime credentials');
      databases.add(url.pathname);
      roles.add(url.username);
      const client = createDatabaseClient(url.href, 'public', 'funding-guard-workspace', true);
      const services = createServices(
        client,
        undefined,
        extraction,
        undefined,
        undefined,
        narrative,
        true,
        extractionDeadline,
        storage,
      );
      entries.set(workspace.id, { workspace, client, services });
      const identity = await client.$queryRaw<{ workspace_id: string; generation: number }[]>`
        SELECT workspace_id, generation FROM fg_workspace_binding.identity
      `;
      if (
        identity.length !== 1 ||
        identity[0]?.workspace_id !== workspace.id ||
        identity[0].generation !== workspace.generation
      )
        throw new Error('Workspace database binding does not match');
      await client.business.findUniqueOrThrow({
        where: { id: 'business-demo' },
        select: { id: true },
      });
    }
  } catch {
    await close();
    throw new Error('Hosted workspace registry could not be verified');
  }
  return {
    forWorkspace(workspace: WorkspaceIdentity) {
      const entry = entries.get(workspace.id);
      if (
        !entry ||
        entry.workspace.generation !== workspace.generation ||
        entry.workspace.database_key !== workspace.database_key
      )
        fail(503, 'WORKSPACE_UNAVAILABLE');
      return entry.services;
    },
    close,
  };
}

export async function openHosted(
  env: NodeJS.ProcessEnv,
  extraction?: ExtractionProvider,
  narrative?: NarrativeProvider,
  storage?: StorageGuard,
) {
  const config = hostedConfig(env);
  const pool = controlPool(config.controlUrl.href);
  const control = createControl(pool, config.deadline, config.externalIdleHours);
  try {
    const registry = await openWorkspaceRegistry(
      control,
      await readRegistryFile(config.registryFile),
      config.controlUrl,
      config.capacity,
      extraction,
      narrative,
      undefined,
      storage,
    );
    return {
      control,
      registry,
      origin: config.origin,
      cursorKey: config.cursorKey,
      async close() {
        try {
          await registry.close();
        } finally {
          await pool.end();
        }
      },
    };
  } catch (error) {
    await pool.end();
    throw error;
  }
}
export type HostedAccess = Pick<
  Awaited<ReturnType<typeof openHosted>>,
  'control' | 'registry' | 'origin' | 'cursorKey'
> & { inference?: HostedInference; ingress?: Ingress };
