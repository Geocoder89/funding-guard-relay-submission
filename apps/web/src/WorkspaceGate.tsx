import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import App from './App';
import { apiRequest, ApiError } from './api/client';
import { closeWorkspaceSession, openWorkspaceSession } from './api/workspace-session';
import type { WorkspaceSession } from './api/workspace-session';

type SessionResponse =
  { mode: 'development' } | { mode: 'hosted'; session: WorkspaceSession | null };
function isSession(value: unknown): value is SessionResponse {
  if (!value || typeof value !== 'object' || !('mode' in value)) return false;
  if (value.mode === 'development') return true;
  if (value.mode !== 'hosted' || !('session' in value)) return false;
  const session = value.session;
  return (
    session === null ||
    (!!session &&
      typeof session === 'object' &&
      ['context', 'csrf', 'journal'].every((key) => {
        const token = (session as Record<string, unknown>)[key];
        return typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token);
      }))
  );
}
function sessionRequest(path: string, signal: AbortSignal, request?: RequestInit) {
  return apiRequest(`/api/session${path}`, isSession, signal, request);
}

export function WorkspaceGate() {
  const [result, setResult] = useState<SessionResponse | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [unconfirmedLogout, setUnconfirmedLogout] = useState<WorkspaceSession | null>(null);
  const [retry, setRetry] = useState(0);
  const action = useRef<AbortController | null>(null);

  function show(response: SessionResponse) {
    if (response.mode === 'hosted' && response.session) {
      openWorkspaceSession(response.session, () => {
        setError('This session expired or was replaced. Sign in again.');
        setResult({ mode: 'hosted', session: null });
      });
    } else closeWorkspaceSession();
    setResult(response);
  }

  useEffect(() => {
    const controller = new AbortController();
    void sessionRequest('', controller.signal)
      .then((response) => {
        if (!controller.signal.aborted) show(response);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError('Workspace access is unavailable. Try again.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setBusy(false);
      });
    return () => {
      controller.abort();
      action.current?.abort();
      closeWorkspaceSession();
    };
  }, [retry]);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (action.current) return;
    const form = event.currentTarget;
    const code = String(new FormData(form).get('code') ?? '').trim();
    form.reset();
    const controller = new AbortController();
    action.current = controller;
    setBusy(true);
    setError('');
    try {
      const response = await sessionRequest('/redeem', controller.signal, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code }),
      });
      if (!controller.signal.aborted && response.mode === 'hosted' && response.session)
        show(response);
    } catch (failure) {
      if (!controller.signal.aborted)
        setError(
          failure instanceof ApiError && failure.code === 'INVITATION_UNAVAILABLE'
            ? 'This invitation is unavailable. Ask the owner for a new code.'
            : 'Sign-in could not be completed. If the code was used, ask the owner for a replacement.',
        );
    } finally {
      if (!controller.signal.aborted) setBusy(false);
      action.current = null;
    }
  }

  async function logout(session: WorkspaceSession) {
    if (action.current) return;
    const controller = new AbortController();
    action.current = controller;
    closeWorkspaceSession();
    setResult({ mode: 'hosted', session: null });
    setUnconfirmedLogout(session);
    setBusy(true);
    setError('');
    try {
      await sessionRequest('/logout', controller.signal, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Workspace-Context': session.context,
          'X-CSRF-Token': session.csrf,
        },
        body: '{}',
      });
      if (!controller.signal.aborted) setUnconfirmedLogout(null);
    } catch (failure) {
      if (!controller.signal.aborted) {
        if (
          failure instanceof ApiError &&
          ['AUTH_REQUIRED', 'SESSION_CHANGED'].includes(failure.code)
        )
          setUnconfirmedLogout(null);
        else setError('Sign-out could not be confirmed. Try again.');
      }
    } finally {
      if (!controller.signal.aborted) setBusy(false);
      action.current = null;
    }
  }

  if (result?.mode === 'development') return <App />;
  const identity = result?.session;
  if (identity)
    return (
      <App
        key={identity.context}
        journal={identity.journal}
        onLogout={() => void logout(identity)}
      />
    );
  return (
    <main className="fg-signin">
      <p className="fg-eyebrow">Funding Guard · Synthetic workspace</p>
      <h1>Sign in with an invitation</h1>
      <p>Use the private code from the owner. This demo is for synthetic data only.</p>
      {error && (
        <p role="alert" className="fg-notice">
          {error}
        </p>
      )}
      {busy && <p role="status">Checking workspace access…</p>}
      {unconfirmedLogout ? (
        <button
          className="fg-button"
          disabled={busy}
          onClick={() => void logout(unconfirmedLogout)}
        >
          Retry sign-out
        </button>
      ) : result ? (
        <form onSubmit={(event) => void signIn(event)}>
          <label htmlFor="fg-invitation">Invitation code</label>
          <input
            id="fg-invitation"
            name="code"
            type="password"
            required
            maxLength={120}
            autoComplete="off"
            spellCheck={false}
            disabled={busy}
          />
          <button type="submit" className="fg-button fg-primary" disabled={busy}>
            Sign in
          </button>
        </form>
      ) : (
        !busy && (
          <button
            className="fg-button"
            onClick={() => {
              setBusy(true);
              setError('');
              setRetry((n) => n + 1);
            }}
          >
            Try again
          </button>
        )
      )}
    </main>
  );
}
