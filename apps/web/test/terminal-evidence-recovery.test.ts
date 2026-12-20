import { afterEach, describe, expect, test, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ExtractionRequest, PortfolioResponse } from '@funding-guard/contracts';
import { createEvidenceMutationStore } from '../src/evidence/store';
import { sha256, terminalArchiveKey } from '../src/evidence/terminal-recovery';
import type { TerminalRecoveryAuthority } from '../src/evidence/terminal-recovery';
import { ApiError } from '../src/api/client';
import { evidenceFixture, memoryStorage } from './evidence.fixture';
import { portfolioFixture } from './portfolio.fixture';
import { MutationNotice } from '../src/evidence/Evidence';
import { scopedJournal } from '../src/api/workspace-session';

const journalKey = 'funding-guard-evidence-intent-v1';
afterEach(() => vi.restoreAllMocks());
const scope = 'fixture-owner-journal';
const original: ExtractionRequest = {
  expectedProvider: 'BEDROCK',
  expectedSnapshotVersion: 1,
  sourceType: 'MANUAL_NOTE',
  sourceReference: 'Synthetic original source',
  originalText: 'Kitchen bill-a outstanding balance USD 10,000.00 due 2026-12-01',
  observedAt: '2026-12-01T12:00:00Z',
};
const distinct: ExtractionRequest = {
  ...original,
  sourceType: 'SUPPLIER_EMAIL',
  sourceReference: 'Separately authored supplier statement',
  originalText:
    'Supplier notice. The open balance for Kitchen bill-a is USD 10,000, due 2026-12-01.',
};

async function fixture(overrides: Record<string, unknown> = {}) {
  const portfolio = portfolioFixture();
  const record = evidenceFixture();
  const now = Date.now();
  const receipt = JSON.stringify({
    version: 'fg-terminal-extraction-receipt-v1',
    attemptId: '00000000-0000-4000-8000-000000000001',
    deploymentId: '00000000-0000-4000-8000-000000000002',
    workspaceScopeHash: await sha256(scope),
    requestHash: await sha256(JSON.stringify(original)),
    historicalIntentHash: 'a'.repeat(64),
    providerRequestHash: 'b'.repeat(64),
    businessId: portfolio.snapshot.businessId,
    snapshotVersion: 1,
    state: 'UNCERTAIN',
    retainedMicroUsd: 240_000,
    evidenceCount: 0,
    inFlightCount: 0,
    witnessMatches: true,
    servicesDrained: true,
    checkedAtMs: now - 1000,
    expiresAtMs: now + 60_000,
    ...overrides,
  });
  const authority = { journal: scope, receiptHash: await sha256(receipt) };
  const storage = memoryStorage();
  const originalJournal = JSON.stringify({ kind: 'EXTRACT', request: original });
  storage.setItem(journalKey, originalJournal);
  const api = {
    extract: vi.fn(async () => ({ evidence: record, snapshotVersion: 2 })),
    submit: vi.fn(async () => ({ evidence: record, snapshotVersion: 2 })),
    review: vi.fn(async () => ({ evidence: record, snapshotVersion: 2 })),
    portfolio: vi.fn<() => Promise<PortfolioResponse>>(async () => portfolio),
    list: vi.fn(async (): Promise<{ items: (typeof record)[]; next: null }> => ({
      items: [],
      next: null,
    })),
  };
  const build = (allowed: TerminalRecoveryAuthority | false = authority, canStart = () => true) =>
    createEvidenceMutationStore(storage, api, canStart, undefined, allowed || undefined);
  return { receipt, authority, originalJournal, storage, portfolio, record, api, build };
}

describe('explicit terminal extraction recovery', () => {
  test('archives exact journal and receipt, then admits a separate source through the normal store', async () => {
    const f = await fixture();
    const store = f.build();
    expect(store.canAcknowledgeTerminalExtraction()).toBe(true);
    await expect(store.dispatch({ kind: 'EXTRACT', request: distinct })).resolves.toBe(false);
    expect(f.api.extract).not.toHaveBeenCalled();
    await expect(store.acknowledgeTerminalExtraction(f.receipt)).resolves.toBe(true);
    expect(f.storage.getItem(journalKey)).toBeNull();
    expect(JSON.parse(f.storage.getItem(terminalArchiveKey)!)).toEqual({
      journal: f.originalJournal,
      receipt: f.receipt,
    });
    expect(f.api.extract).not.toHaveBeenCalled();
    const reloaded = f.build();
    expect(reloaded.getSnapshot()).toMatchObject({
      archivedExtraction: original,
      uncertain: false,
    });
    await expect(reloaded.dispatch({ kind: 'EXTRACT', request: original })).resolves.toBe(false);
    expect(f.api.extract).not.toHaveBeenCalled();
    await expect(reloaded.dispatch({ kind: 'EXTRACT', request: distinct })).resolves.toBe(true);
    expect(f.api.extract).toHaveBeenCalledExactlyOnceWith(distinct, expect.any(AbortSignal));
    expect(f.storage.getItem(terminalArchiveKey)).not.toBeNull();
  });

  test.each([
    ['reservation stays open', { state: 'RESERVED' }],
    ['claim is sending', { state: 'SENDING' }],
    ['accounted reply', { state: 'ACCOUNTED' }],
    ['unresolved in-flight attempt', { inFlightCount: 1 }],
    ['retained debit mismatch', { retainedMicroUsd: 239_999 }],
    ['usage witness mismatch', { witnessMatches: false }],
    ['process drainage unverified', { servicesDrained: false }],
    ['evidence already exists', { evidenceCount: 1 }],
    ['receipt for a different scope', { workspaceScopeHash: 'a'.repeat(64) }],
    ['receipt for a different extraction', { requestHash: 'a'.repeat(64) }],
    ['receipt for an older snapshot', { snapshotVersion: 0 }],
    ['expired receipt', { expiresAtMs: 0 }],
    ['receipt exceeds the freshness bound', { expiresAtMs: Number.MAX_SAFE_INTEGER }],
    ['future verification', { checkedAtMs: Number.MAX_SAFE_INTEGER }],
  ] as const)('refuses %s even if the bytes were pinned', async (_reason, override) => {
    const f = await fixture(override);
    const store = f.build();
    await expect(store.acknowledgeTerminalExtraction(f.receipt)).resolves.toBe(false);
    expect(store.getSnapshot().uncertain).toBe(true);
    expect(f.storage.getItem(journalKey)).toBe(f.originalJournal);
    expect(f.storage.getItem(terminalArchiveKey)).toBeNull();
    expect(f.api.portfolio).not.toHaveBeenCalled();
    expect(f.api.extract).not.toHaveBeenCalled();
  });

  test('requires the release pin and exact receipt bytes', async () => {
    const f = await fixture();
    const disabled = f.build(false);
    expect(disabled.canAcknowledgeTerminalExtraction()).toBe(false);
    expect(renderToStaticMarkup(createElement(MutationNotice, { store: disabled }))).not.toContain(
      'Acknowledge terminal extraction',
    );
    expect(renderToStaticMarkup(createElement(MutationNotice, { store: f.build() }))).toContain(
      'Acknowledge terminal extraction',
    );
    await expect(disabled.acknowledgeTerminalExtraction(f.receipt)).resolves.toBe(false);
    await expect(f.build().acknowledgeTerminalExtraction(f.receipt + '\n')).resolves.toBe(false);
    expect(f.storage.getItem(journalKey)).toBe(f.originalJournal);
    expect(f.api.portfolio).not.toHaveBeenCalled();
  });

  test('rejects a concurrent change between two authoritative portfolio reads', async () => {
    const f = await fixture();
    f.api.portfolio.mockResolvedValueOnce(f.portfolio).mockResolvedValueOnce({
      ...f.portfolio,
      snapshot: { ...f.portfolio.snapshot, version: 2 },
    });
    await expect(f.build().acknowledgeTerminalExtraction(f.receipt)).resolves.toBe(false);
    expect(f.storage.getItem(journalKey)).toBe(f.originalJournal);
    expect(f.storage.getItem(terminalArchiveKey)).toBeNull();
    expect(f.api.extract).not.toHaveBeenCalled();
  });

  test('rejects evidence history that disagrees or cannot be verified', async () => {
    const f = await fixture();
    const store = f.build();
    f.api.list.mockResolvedValueOnce({ items: [f.record], next: null });
    await expect(store.acknowledgeTerminalExtraction(f.receipt)).resolves.toBe(false);
    f.api.list.mockRejectedValueOnce(new ApiError('REQUEST_TIMEOUT'));
    await expect(store.acknowledgeTerminalExtraction(f.receipt)).resolves.toBe(false);
    expect(f.storage.getItem(journalKey)).toBe(f.originalJournal);
    expect(f.storage.getItem(terminalArchiveKey)).toBeNull();
  });

  test('refuses to unlock while the workspace gate reports another unresolved action', async () => {
    const f = await fixture();
    await expect(
      f.build(f.authority, () => false).acknowledgeTerminalExtraction(f.receipt),
    ).resolves.toBe(false);
    expect(f.storage.getItem(journalKey)).toBe(f.originalJournal);
    expect(f.api.portfolio).not.toHaveBeenCalled();
  });

  test('refuses to retire a browser request while its dispatch is still running', async () => {
    const f = await fixture();
    f.storage.removeItem(journalKey);
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    f.api.extract.mockImplementationOnce(async () => {
      await pending;
      throw new ApiError('AI_OUTCOME_UNKNOWN', 503);
    });
    const store = f.build();
    const dispatch = store.dispatch({ kind: 'EXTRACT', request: original });
    expect(store.getSnapshot().busy).toBe(true);
    await expect(store.acknowledgeTerminalExtraction(f.receipt)).resolves.toBe(false);
    expect(f.api.portfolio).not.toHaveBeenCalled();
    expect(f.storage.getItem(terminalArchiveKey)).toBeNull();
    finish();
    await dispatch;
    expect(f.storage.getItem(journalKey)).toBe(f.originalJournal);
  });

  test('failed archival retains the original, and failed removal is recoverable on reload', async () => {
    const f = await fixture();
    const write = vi.spyOn(f.storage, 'setItem').mockImplementationOnce(() => {
      throw new Error('Storage full');
    });
    const store = f.build();
    await expect(store.acknowledgeTerminalExtraction(f.receipt)).resolves.toBe(false);
    expect(f.storage.getItem(journalKey)).toBe(f.originalJournal);
    write.mockRestore();
    const remove = vi.spyOn(f.storage, 'removeItem').mockImplementationOnce(() => {
      throw new Error('Storage unavailable');
    });
    await expect(store.acknowledgeTerminalExtraction(f.receipt)).resolves.toBe(false);
    expect(f.storage.getItem(journalKey)).toBe(f.originalJournal);
    const storedArchive = f.storage.getItem(terminalArchiveKey);
    expect(storedArchive).not.toBeNull();
    remove.mockRestore();
    const reloaded = f.build();
    expect(reloaded.getSnapshot().uncertain).toBe(true);
    await expect(reloaded.acknowledgeTerminalExtraction(f.receipt)).resolves.toBe(true);
    expect(f.storage.getItem(terminalArchiveKey)).toBe(storedArchive);
    expect(f.storage.getItem(journalKey)).toBeNull();
  });

  test('isolates the owner archive and allows reviewer evidence actions before and after expiry', async () => {
    const f = await fixture();
    const shared: Storage = { ...f.storage, length: 0, clear() {}, key: () => null };
    const ownerStorage = scopedJournal(shared, scope);
    const reviewerStorage = scopedJournal(shared, 'reviewer-journal');
    ownerStorage.setItem(journalKey, f.originalJournal);
    const owner = createEvidenceMutationStore(
      ownerStorage,
      f.api,
      undefined,
      undefined,
      f.authority,
    );
    await expect(owner.acknowledgeTerminalExtraction(f.receipt)).resolves.toBe(true);
    const archived = ownerStorage.getItem(terminalArchiveKey);
    expect(archived).not.toBeNull();
    for (const expired of [false, true]) {
      if (expired) vi.spyOn(Date, 'now').mockReturnValue(JSON.parse(f.receipt).expiresAtMs);
      try {
        const reviewer = createEvidenceMutationStore(reviewerStorage, f.api, undefined, undefined, {
          ...f.authority,
          journal: 'reviewer-journal',
        });
        expect(reviewer.getSnapshot()).toMatchObject({
          uncertain: false,
          archivedExtraction: null,
        });
        expect(reviewer.canAcknowledgeTerminalExtraction()).toBe(false);
        await expect(
          reviewer.dispatch({
            kind: 'REVIEW',
            id: f.record.id,
            request: {
              action: 'DISMISS',
              expectedSnapshotVersion: 1,
              expectedRevisionId: null,
              reason: 'Synthetic reviewer disposition',
            },
          }),
        ).resolves.toBe(true);
        expect(reviewer.getSnapshot().record).toEqual(f.record);
        expect(reviewerStorage.getItem(terminalArchiveKey)).toBeNull();
        expect(ownerStorage.getItem(terminalArchiveKey)).toBe(archived);
      } finally {
        vi.restoreAllMocks();
      }
    }
    expect(f.api.review).toHaveBeenCalledTimes(2);
  });

  test('preserves both records if retirement was interrupted and the receipt then expires', async () => {
    const f = await fixture();
    vi.spyOn(f.storage, 'removeItem').mockImplementationOnce(() => {
      throw new Error('interrupted');
    });
    await expect(f.build().acknowledgeTerminalExtraction(f.receipt)).resolves.toBe(false);
    const archive = f.storage.getItem(terminalArchiveKey);
    expect(archive).not.toBeNull();
    const now = vi.spyOn(Date, 'now').mockReturnValue(JSON.parse(f.receipt).expiresAtMs);
    const owner = f.build();
    await expect(owner.acknowledgeTerminalExtraction(f.receipt)).resolves.toBe(false);
    await expect(owner.dispatch({ kind: 'EXTRACT', request: distinct })).resolves.toBe(false);
    const replacement = JSON.stringify({
      ...JSON.parse(f.receipt),
      checkedAtMs: now(),
      expiresAtMs: now() + 60_000,
    });
    await expect(
      f
        .build({ journal: scope, receiptHash: await sha256(replacement) })
        .acknowledgeTerminalExtraction(replacement),
    ).resolves.toBe(false);
    expect(f.storage.getItem(terminalArchiveKey)).toBe(archive);
    expect(f.storage.getItem(journalKey)).toBe(f.originalJournal);
    expect(owner.getSnapshot().uncertain).toBe(true);
    expect(f.api.extract).not.toHaveBeenCalled();
  });
});
