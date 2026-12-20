import { expect, test, vi } from 'vitest';
import { createLocalHostedFixtures } from '../../api/scripts/hosted/local-fixtures.js';
import { databaseTestUrl } from '../../api/test/database.helpers.js';
import { createControl, controlPool, newToken } from '../../api/src/access/control.js';
import { createInviteAdmin } from '../../api/src/access/admin.js';
import { openWorkspaceRegistry } from '../../api/src/access/registry.js';
import { createApp } from '../../api/src/http/app.js';
import { createDecisionStore } from '../src/decisions/store';
import { createEvidenceMutationStore } from '../src/evidence/store';
import { fetchPortfolio } from '../src/api/client';
import { fetchEvidence, submitEvidence, reviewEvidence } from '../src/api/evidence';
import { openWorkspaceSession, closeWorkspaceSession } from '../src/api/workspace-session';
import { evidenceRequest, memoryStorage } from './evidence.fixture';

const origin = 'https://localhost:5443';
type Session = { cookie: string; context: string; csrf: string; journal: string };
const proposal = {
  transfers: [{ sourceAccountId: 'A', destinationAccountId: 'B', amountCents: 400000 }],
  alternativeDestinationAccountId: 'B',
};

test('real decision recovery and evidence reconciliation cannot follow a replacement session', async () => {
  const deadline = new Date(Date.now() + 86400000);
  const fixture = await createLocalHostedFixtures(
    databaseTestUrl(),
    deadline,
    ['owner', 'relay-1'],
    2,
  );
  const runtime = controlPool(fixture.control.runtime.href);
  const operator = controlPool(fixture.control.adminDb.href);
  const control = createControl(runtime, deadline);
  const admin = createInviteAdmin(operator, deadline);
  try {
    const registry = await openWorkspaceRegistry(
      control,
      fixture.credentials,
      fixture.control.runtime,
      2,
    );
    const server = createApp(undefined, () => {}, {
      control,
      registry,
      origin,
      cursorKey: newToken(),
    }).listen(0, '127.0.0.1');
    try {
      await new Promise<void>((done) => server.once('listening', done));
      const endPoint = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
      async function login(
        slot: string,
        operation: 'ISSUE' | 'REPLACE' = 'ISSUE',
      ): Promise<Session> {
        const invite = await admin.change({
          operation,
          slot,
          operator: 'test',
          reason: 'Hosted session transition',
          expires: deadline,
        });
        const response = await browserFetch(endPoint + '/api/session/redeem', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: origin },
          body: JSON.stringify({ code: invite!.code }),
        });
        expect(response.status).toBe(200);
        return {
          ...((await response.json()) as { session: Session }).session,
          cookie: response.headers.get('set-cookie')!.split(';')[0]!,
        };
      }
      const browserFetch = globalThis.fetch;
      const original = await login('owner');
      const replacement = await login('relay-1');
      const evaluated = await browserFetch(endPoint + '/api/decisions/evaluate', {
        method: 'POST',
        headers: {
          Cookie: original.cookie,
          'X-Workspace-Context': original.context,
          'X-CSRF-Token': original.csrf,
          'Content-Type': 'application/json',
          Origin: origin,
        },
        body: JSON.stringify(proposal),
      });
      expect(evaluated.status).toBe(201);
      const saved = (await evaluated.json()) as {
        id: string;
        snapshotVersion: number;
        results: { plans: { id: string }[] };
      };
      const selectionJournal = 'funding-guard-selection-attempt-v1';
      const evidenceJournal = 'funding-guard-evidence-intent-v1';
      const storage = memoryStorage();
      storage.setItem(
        selectionJournal,
        JSON.stringify({
          decisionId: saved.id,
          request: {
            planId: saved.results.plans[0]!.id,
            expectedSnapshotVersion: saved.snapshotVersion,
            acknowledgements: { residualPortfolioGaps: false },
          },
          key: 'isolated-recovery-test',
        }),
      );
      storage.setItem(
        evidenceJournal,
        JSON.stringify({ kind: 'SUBMIT', request: evidenceRequest }),
      );
      let session = original;
      const paths: string[] = [];
      const mount = (next: Session) => {
        session = next;
        openWorkspaceSession(next, () => {});
      };
      vi.stubGlobal('fetch', (path: string, init: RequestInit) => {
        paths.push(path);
        const headers = new Headers(init.headers);
        headers.set('Cookie', session.cookie);
        headers.set('Origin', origin);
        return browserFetch(endPoint + path, { ...init, headers });
      });
      try {
        mount(original);
        const decisions = createDecisionStore(storage);
        decisions.subscribe(() => {
          if (decisions.getSnapshot().decision && session === original) mount(replacement);
        });
        await decisions.recover();
        expect(paths).toEqual([`/api/decisions/${saved.id}`]);
        expect(decisions.getSnapshot()).toMatchObject({
          uncertain: true,
          selection: null,
          error: { code: 'REQUEST_CANCELLED' },
        });
        expect(storage.getItem(selectionJournal)).not.toBeNull();

        mount(original);
        paths.length = 0;
        const evidence = createEvidenceMutationStore(storage, {
          submit: submitEvidence,
          review: reviewEvidence,
          list: fetchEvidence,
          async portfolio(signal) {
            const result = await fetchPortfolio(signal);
            mount(await login('owner', 'REPLACE'));
            return result;
          },
        });
        await evidence.reconcile();
        expect(paths).toEqual(['/api/portfolio']);
        expect(evidence.getSnapshot()).toMatchObject({
          uncertain: true,
          reconciliation: null,
          error: { code: 'REQUEST_CANCELLED' },
        });
        expect(storage.getItem(evidenceJournal)).not.toBeNull();
      } finally {
        closeWorkspaceSession();
        vi.unstubAllGlobals();
      }
    } finally {
      await new Promise<void>((done) => server.close(() => done()));
      await registry.close();
    }
  } finally {
    await runtime.end();
    await operator.end();
    await fixture.close();
  }
}, 30_000);
