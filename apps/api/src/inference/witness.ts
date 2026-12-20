import {
  chmodSync,
  chownSync,
  closeSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { uuid } from './policy.js';

// Independent, private local state. Never copy or restore this directory with the control DB.
function syncPath(directory: string) {
  const parent = openSync(directory, 'r');
  try {
    fsyncSync(parent);
  } finally {
    closeSync(parent);
  }
}

export function durableMarker(directory: string, name: string, data: string) {
  const file = openSync(join(directory, name), 'wx', 0o600);
  try {
    writeFileSync(file, data);
    fsyncSync(file);
  } finally {
    closeSync(file);
  }
  syncPath(directory);
}

export function initializeWitness(directory: string, id: string) {
  mkdirSync(directory, { mode: 0o700 });
  durableMarker(directory, 'deployment', id);
}

export function readWitness(directory: string, deployment: string, allowRootOperator = false) {
  const dir = lstatSync(directory);
  const uid = process.getuid?.();
  if (
    !dir.isDirectory() ||
    (dir.mode & 0o077) !== 0 ||
    (dir.uid !== uid && !(uid === 0 && allowRootOperator))
  )
    throw new Error('Private inference witness required');
  const bound = join(directory, 'deployment');
  const meta = lstatSync(bound);
  if (!meta.isFile() || meta.size !== 36 || readFileSync(bound, 'utf8') !== deployment)
    throw new Error('Deployment witness mismatch');
  const names = readdirSync(directory);
  const claims = names
    .filter((name) => name.startsWith('claim-'))
    .map((name) => uuid.parse(name.slice(6)));
  return { claims, suspended: names.includes('suspended') };
}

interface Continuation {
  id: string;
  predecessor_id: string | null;
  approval_digest: string | null;
  operating_sequence?: number | null;
}

function continuationBinding(deployment: Continuation) {
  return JSON.stringify([deployment.predecessor_id, deployment.id, deployment.approval_digest]);
}

function requireUnusedPredecessor(
  directory: string,
  id: string,
  continued: boolean,
  root: boolean,
) {
  const witness = readWitness(directory, id, root);
  const names = readdirSync(directory).sort().join(',');
  const expected = continued ? 'continuation,deployment,suspended' : 'deployment,suspended';
  const marker = lstatSync(join(directory, 'suspended'));
  if (!witness.suspended || names !== expected || !marker.isFile() || marker.size !== 0)
    throw new Error('An unused suspended predecessor witness is required');
}

export function requireNoContinuation(directory: string) {
  try {
    lstatSync(join(dirname(directory), 'continuation-approval'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw error;
  }
  throw new Error('Independent continuation approval already exists');
}

function continuationParent(directory: string) {
  const parent = dirname(directory);
  const identity = lstatSync(parent);
  if (!identity.isDirectory() || (identity.mode & 0o027) !== 0)
    throw new Error('Protected continuation parent required');
  return { parent, identity, marker: join(parent, 'continuation-approval') };
}

export function initializeContinuationWitness(directory: string, deployment: Continuation) {
  if (!deployment.predecessor_id) throw new Error('A predecessor is required');
  requireUnusedPredecessor(directory, deployment.predecessor_id, false, true);
  const { parent, identity, marker } = continuationParent(directory);
  const predecessor = lstatSync(directory);
  // Write the one-way fence before creating the successor or committing its database row.
  durableMarker(parent, 'continuation-approval', continuationBinding(deployment));
  if (process.getuid?.() === 0) chownSync(marker, identity.uid, identity.gid);
  chmodSync(marker, 0o440);
  syncPath(marker);
  syncPath(parent);
  const child = join(directory, 'continuation');
  initializeWitness(child, deployment.id);
  if (process.getuid?.() === 0) {
    chownSync(join(child, 'deployment'), predecessor.uid, predecessor.gid);
    chownSync(child, predecessor.uid, predecessor.gid);
  }
  syncPath(join(child, 'deployment'));
  syncPath(child);
  syncPath(directory);
}

export function witnessDirectory(
  directory: string,
  deployment: Continuation,
  root = false,
  historical = false,
) {
  if (deployment.operating_sequence) return operatingPath(directory, deployment);
  if (!historical) {
    try {
      lstatSync(operatingRoot(directory));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT')
        return legacyWitnessDirectory(directory, deployment, root);
      throw error;
    }
    throw new Error('Legacy inference authorization has been fenced');
  }
  return legacyWitnessDirectory(directory, deployment, root, true);
}

function legacyWitnessDirectory(
  directory: string,
  deployment: Continuation,
  root: boolean,
  historical = false,
) {
  if (!deployment.predecessor_id) {
    if (!historical) requireNoContinuation(directory);
    return directory;
  }
  requireUnusedPredecessor(directory, deployment.predecessor_id, true, root);
  const { marker: path, identity } = continuationParent(directory);
  const marker = lstatSync(path);
  const binding = continuationBinding(deployment);
  if (
    !marker.isFile() ||
    marker.size !== binding.length ||
    (marker.mode & 0o777) !== 0o440 ||
    marker.uid !== identity.uid ||
    marker.gid !== identity.gid ||
    readFileSync(path, 'utf8') !== binding
  )
    throw new Error('Continuation witness binding mismatch');
  return join(directory, 'continuation');
}

const operatingRoot = (directory: string) => join(dirname(directory), 'operating-windows');

function operatingIdentity(directory: string) {
  const { identity } = continuationParent(directory);
  const root = operatingRoot(directory);
  const entry = lstatSync(root);
  if (
    !entry.isDirectory() ||
    (entry.mode & 0o777) !== 0o750 ||
    entry.uid !== identity.uid ||
    entry.gid !== identity.gid
  )
    throw new Error('Protected operating witness required');
  return { root, identity };
}

function operatingPath(directory: string, deployment: Continuation) {
  const { root, identity } = operatingIdentity(directory);
  const sequence = deployment.operating_sequence;
  if (!sequence || !Number.isSafeInteger(sequence) || sequence < 1)
    throw new Error('Invalid operating sequence');
  const marker = join(root, sequence + '.json');
  const meta = lstatSync(marker);
  const binding = continuationBinding(deployment);
  if (
    !meta.isFile() ||
    (meta.mode & 0o777) !== 0o440 ||
    meta.size !== binding.length ||
    meta.uid !== identity.uid ||
    meta.gid !== identity.gid ||
    readFileSync(marker, 'utf8') !== binding
  )
    throw new Error('Operating witness binding mismatch');
  return join(root, String(sequence));
}

export function verifyOperatingInventory(directory: string, count: number) {
  if (count === 0) {
    try {
      lstatSync(operatingRoot(directory));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw error;
    }
    throw new Error('Operating witness is ahead of database');
  }
  const { root } = operatingIdentity(directory);
  const expected = Array.from({ length: count }, (_, i) => [String(i + 1), i + 1 + '.json']).flat();
  if (readdirSync(root).sort().join(',') !== expected.sort().join(','))
    throw new Error('Operating witness does not match the database lineage');
}

export function initializeOperatingWitness(directory: string, deployment: Continuation) {
  const sequence = deployment.operating_sequence;
  if (!sequence) throw new Error('Operating sequence required');
  verifyOperatingInventory(directory, sequence - 1);
  const { identity } = continuationParent(directory);
  const root = operatingRoot(directory);
  if (sequence === 1) {
    mkdirSync(root, { mode: 0o750 });
    chmodSync(root, 0o750);
    if (process.getuid?.() === 0) chownSync(root, identity.uid, identity.gid);
    syncPath(dirname(root));
  }
  const marker = join(root, sequence + '.json');
  durableMarker(root, sequence + '.json', continuationBinding(deployment));
  if (process.getuid?.() === 0) chownSync(marker, identity.uid, identity.gid);
  chmodSync(marker, 0o440);
  syncPath(marker);
  const child = operatingPath(directory, deployment);
  initializeWitness(child, deployment.id);
  if (process.getuid?.() === 0) {
    const broker = lstatSync(directory);
    chownSync(join(child, 'deployment'), broker.uid, broker.gid);
    chownSync(child, broker.uid, broker.gid);
  }
  syncPath(join(child, 'deployment'));
  syncPath(child);
  syncPath(root);
}

export function verifyWitnessAttempts(
  path: string,
  operating: boolean,
  attempts: readonly { id: string; state: string; claimed_at: Date | null }[],
  legacyRoot = false,
) {
  const files = new Set(['deployment', 'suspended']);
  for (const attempt of attempts) {
    const id = uuid.parse(attempt.id);
    if (operating) files.add('reserve-' + id);
    if (attempt.claimed_at) files.add('claim-' + id);
    if (attempt.state === 'ACCOUNTED' || attempt.state === 'UNCERTAIN') files.add('usage-' + id);
  }
  const entries = readdirSync(path);
  files.delete('suspended');
  const actual = entries.filter(
    (name) => name !== 'suspended' && !(legacyRoot && name === 'continuation'),
  );
  // An orphaned or missing reservation/claim cannot be made available by a DB restore.
  if (actual.length !== files.size || actual.some((name) => !files.has(name)))
    throw new Error('Attempt history and witness differ');
  for (const name of actual.filter((name) => name !== 'deployment')) {
    const info = lstatSync(join(path, name));
    if (
      !info.isFile() ||
      (info.mode & 0o077) !== 0 ||
      (!name.startsWith('usage-') && info.size !== 0)
    )
      throw new Error('Invalid witness attempt record');
  }
}

export function observedUsage(directory: string, deployment: string, attempt: string): unknown {
  try {
    readWitness(directory, deployment, true);
    const path = join(directory, 'usage-' + uuid.parse(attempt));
    const file = lstatSync(path);
    if (!file.isFile() || (file.mode & 0o077) !== 0 || file.size > 2_097_152) return null;
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}
