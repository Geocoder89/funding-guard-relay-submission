import {
  closeSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  renameSync,
  rmdirSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const intelligenceLedgerDirectory = join(
  homedir(),
  '.funding-guard-intelligence-evaluation',
);
export const intelligenceAllowance = 30;
export const narrativeLedgerDirectory = join(
  homedir(),
  '.funding-guard-intelligence-v2-evaluation',
);
export const narrativeAllowance = 6;

function privateDirectory(path: string) {
  const info = lstatSync(path);
  if (!info.isDirectory() || (info.mode & 0o777) !== 0o700 || info.uid !== process.getuid?.())
    throw new Error('Private intelligence ledger directory required');
}

function syncDirectory(path: string) {
  const fd = openSync(path, 'r');
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

export function reserveIntelligenceAttempt(directory: string) {
  return reserveAttempt(directory, intelligenceAllowance);
}
export function reserveNarrativeAttempt(directory: string) {
  return reserveAttempt(directory, narrativeAllowance);
}

function reserveAttempt(directory: string, allowance: number) {
  const slots = Array.from({ length: allowance }, (_, index) => 'attempt-' + (index + 1));
  privateDirectory(directory);
  const active = join(directory, 'in-flight');
  mkdirSync(active, { mode: 0o700 });
  let mayRelease = true;
  try {
    const entries = readdirSync(directory).filter((name) => name !== 'in-flight');
    for (const entry of entries) {
      if (!slots.includes(entry) && entry !== 'suspended')
        throw new Error('Invalid intelligence ledger entry');
      privateDirectory(join(directory, entry));
      if (readdirSync(join(directory, entry)).length)
        throw new Error('Invalid intelligence ledger marker');
    }
    if (entries.includes('suspended')) throw new Error('Intelligence session suspended');
    // Slots are append-only and contiguous. An unexpected gap requires investigation.
    if (entries.some((_, index) => !entries.includes('attempt-' + (index + 1))))
      throw new Error('Invalid intelligence ledger sequence');
    if (entries.length >= allowance) throw new Error('Intelligence allowance exhausted');
    mayRelease = false;
    mkdirSync(join(directory, 'attempt-' + (entries.length + 1)), { mode: 0o700 });
    // Persist both directory entries before Converse can dispatch. Any failure leaves the lock.
    syncDirectory(directory);
  } catch (error) {
    if (mayRelease) rmdirSync(active);
    throw error;
  }
  return (suspend: boolean) => {
    if (suspend) renameSync(active, join(directory, 'suspended'));
    else rmdirSync(active);
    syncDirectory(directory);
  };
}
