import type { ExtractionRequest } from '@funding-guard/contracts';

export interface TerminalRecoveryAuthority {
  journal: string;
  receiptHash: string;
}

export const terminalArchiveKey = 'funding-guard-evidence-terminal-extraction-v1';
export const terminalReceiptLimit = 4096;
export const terminalHashPattern = /^[a-f0-9]{64}$/;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const receiptLifetimeMs = 15 * 60_000;

export async function sha256(text: string) {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, '0')).join(
    '',
  );
}

interface TerminalReceipt {
  version: 'fg-terminal-extraction-receipt-v1';
  attemptId: string;
  deploymentId: string;
  workspaceScopeHash: string;
  requestHash: string;
  historicalIntentHash: string;
  providerRequestHash: string;
  businessId: string;
  snapshotVersion: number;
  state: 'UNCERTAIN';
  retainedMicroUsd: 240000;
  evidenceCount: 0;
  inFlightCount: 0;
  witnessMatches: true;
  servicesDrained: true;
  checkedAtMs: number;
  expiresAtMs: number;
}

function parseReceipt(text: string): TerminalReceipt {
  const value = JSON.parse(text) as Partial<TerminalReceipt> | null;
  if (
    !value ||
    value.version !== 'fg-terminal-extraction-receipt-v1' ||
    typeof value.attemptId !== 'string' ||
    !uuid.test(value.attemptId) ||
    typeof value.deploymentId !== 'string' ||
    !uuid.test(value.deploymentId) ||
    ![
      value.workspaceScopeHash,
      value.requestHash,
      value.historicalIntentHash,
      value.providerRequestHash,
    ].every((hash) => typeof hash === 'string' && terminalHashPattern.test(hash)) ||
    typeof value.businessId !== 'string' ||
    !value.businessId ||
    !Number.isSafeInteger(value.snapshotVersion) ||
    value.state !== 'UNCERTAIN' ||
    value.retainedMicroUsd !== 240000 ||
    value.evidenceCount !== 0 ||
    value.inFlightCount !== 0 ||
    value.witnessMatches !== true ||
    value.servicesDrained !== true ||
    !Number.isSafeInteger(value.checkedAtMs) ||
    !Number.isSafeInteger(value.expiresAtMs)
  )
    throw new Error('Invalid terminal receipt');
  return value as TerminalReceipt;
}

export async function verifyTerminalReceipt(
  text: string,
  authority: TerminalRecoveryAuthority,
  request: ExtractionRequest,
) {
  if (new TextEncoder().encode(text).length > terminalReceiptLimit)
    throw new Error('Terminal receipt too large');
  if ((await sha256(text)) !== authority.receiptHash)
    throw new Error('Unapproved terminal receipt');
  const receipt = parseReceipt(text);
  const now = Date.now();
  const [scopeHash, requestHash] = await Promise.all([
    sha256(authority.journal),
    sha256(JSON.stringify(request)),
  ]);
  if (
    request.expectedProvider !== 'BEDROCK' ||
    receipt.workspaceScopeHash !== scopeHash ||
    receipt.requestHash !== requestHash ||
    receipt.snapshotVersion !== request.expectedSnapshotVersion ||
    receipt.checkedAtMs > now ||
    now >= receipt.expiresAtMs ||
    receipt.expiresAtMs - receipt.checkedAtMs > receiptLifetimeMs
  )
    throw new Error('Receipt does not match the current extraction');
  return receipt;
}
