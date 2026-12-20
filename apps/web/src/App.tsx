import { Decisions } from './decisions/Decisions';
import { createWorkspace } from './evidence/workspace';
import { Evidence, MutationNotice } from './evidence/Evidence';
import { History } from './history/History';
import type { EvaluationRequest } from '@funding-guard/contracts';
import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import { scopedJournal } from './api/workspace-session';
import { Badge, Portfolio } from './portfolio/Portfolio';
const titles = {
  portfolio: 'Portfolio',
  decision: 'Funding decisions',
  evidence: 'Evidence',
  history: 'Decision history',
};
type Page = keyof typeof titles;
// V5's simple, decorative navigation glyphs; no external icon package needed.
function NavIcon({ page }: { page: Page }) {
  const paths: Record<Page, ReactNode> = {
    portfolio: (
      <>
        <rect x="3" y="3" width="7" height="7" rx="1" />
        <rect x="14" y="3" width="7" height="7" rx="1" />
        <rect x="3" y="14" width="7" height="7" rx="1" />
        <rect x="14" y="14" width="7" height="7" rx="1" />
      </>
    ),
    decision: <path d="M4 7h15m-4-4 4 4-4 4M20 17H5m4-4-4 4 4 4" />,
    evidence: (
      <>
        <path d="M13 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V10Z" />
        <path d="M13 3v7h7M8 15h8m-8 3h5" />
      </>
    ),
    history: (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7v5l3 2" />
      </>
    ),
  };
  return (
    <svg
      aria-hidden="true"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {paths[page]}
    </svg>
  );
}
export default function App({ journal, onLogout }: { journal?: string; onLogout?: () => void }) {
  const [workspace] = useState(() => {
    let storage;
    try {
      storage = journal ? scopedJournal(window.sessionStorage, journal) : window.sessionStorage;
    } catch {
      /* Selection requires recoverable storage. */
    }
    return createWorkspace(storage, journal);
  });
  const store = workspace.decisions;
  const revision = useSyncExternalStore(workspace.subscribe, workspace.getRevision);
  const mutation = useSyncExternalStore(
    workspace.evidence.subscribe,
    workspace.evidence.getSnapshot,
  );
  const decisionState = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const evidenceBlocked = mutation.busy || mutation.uncertain;
  const selectionBlocked = decisionState.busy || decisionState.uncertain;
  const [reassessment, setReassessment] = useState<EvaluationRequest | undefined>();
  const [decisionKey, setDecisionKey] = useState(0);
  const [destination, setDestination] = useState('');
  const [page, setPage] = useState<Page>('portfolio');
  const main = useRef<HTMLElement>(null);
  const focusMain = useRef(false);
  useLayoutEffect(() => {
    if (!focusMain.current) return;
    focusMain.current = false;
    main.current?.focus();
  }, [page]);
  function navigate(next: Page) {
    if (next === page) {
      main.current?.focus();
      return;
    }
    focusMain.current = true;
    setPage(next);
  }

  return (
    <div className="fg-layout">
      <a className="fg-skip" href="#main">
        Skip to content
      </a>
      <nav className="fg-nav" aria-label="Main navigation">
        <div className="fg-brand">
          <span className="fg-mark" aria-hidden="true">
            <svg
              viewBox="0 0 24 24"
              width="24"
              height="24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M12 3 4 6v5c0 5 3 8 8 10 5-2 8-5 8-10V6l-8-3Z" />
              <path d="m8 12 3 3 5-6" />
            </svg>
          </span>
          <div>
            <strong>Funding Guard</strong>
            <small>Synthetic workspace</small>
          </div>
        </div>
        <p className="fg-kicker">WORKSPACE</p>
        {(Object.keys(titles) as Page[]).map((item) => (
          <button
            key={item}
            className={`fg-nav-item ${item === page ? 'fg-active' : ''}`}
            onClick={() => {
              navigate(item);
            }}
            aria-current={page === item ? 'page' : undefined}
          >
            <NavIcon page={item} />
            <span>{titles[item]}</span>
          </button>
        ))}
        {onLogout && (
          <button className="fg-button fg-signout" type="button" onClick={onLogout}>
            Sign out
          </button>
        )}
        <div className="fg-nav-foot">
          <Badge>Demo workspace</Badge>
          <p>
            Synthetic data
            <br />
            No bank accounts connected
          </p>
        </div>
      </nav>
      <main ref={main} id="main" className="fg-main" tabIndex={-1}>
        <div className="fg-crumb">
          Workspace <span aria-hidden="true">/</span> <strong>{titles[page]}</strong>
        </div>
        <div className="fg-page-content">
          <MutationNotice store={workspace.evidence} compact />
          {selectionBlocked && page === 'evidence' && (
            <p className="fg-notice" role="alert">
              Resolve the active funding selection or request before submitting or reviewing
              evidence. Return to Funding decisions for selection recovery.
            </p>
          )}
          {evidenceBlocked && page === 'decision' && (
            <p className="fg-notice" role="alert">
              Resolve the evidence mutation before starting a new funding request. Existing
              selection recovery remains available.
            </p>
          )}
          {page === 'portfolio' ? (
            <Portfolio
              key={revision}
              reviewBlocked={evidenceBlocked || selectionBlocked}
              onEvidence={() => {
                navigate('evidence');
              }}
              onReview={(id) => {
                if (evidenceBlocked || selectionBlocked || !store.edit()) return;
                setDestination(id);
                setReassessment(undefined);
                setDecisionKey((n) => n + 1);
                navigate('decision');
              }}
            />
          ) : page === 'decision' ? (
            <Decisions
              key={`${decisionKey}-${revision}`}
              store={store}
              blocked={evidenceBlocked}
              destination={destination}
              onEvidence={() => {
                navigate('evidence');
              }}
              {...(reassessment ? { initialRequest: reassessment } : {})}
            />
          ) : page === 'evidence' ? (
            <Evidence
              store={workspace.evidence}
              revision={revision}
              blocked={selectionBlocked}
              onReassess={() => {
                navigate('decision');
              }}
            />
          ) : (
            <History
              revision={revision}
              blocked={evidenceBlocked || selectionBlocked}
              onReassess={(request) => {
                if (evidenceBlocked || selectionBlocked || !store.edit()) return;
                setReassessment(request);
                setDecisionKey((n) => n + 1);
                navigate('decision');
              }}
            />
          )}
          <footer className="fg-footer">
            Synthetic USD decision support. No money is moved or reserved. Not a banking or
            financial advice service.
          </footer>
        </div>
      </main>
    </div>
  );
}
